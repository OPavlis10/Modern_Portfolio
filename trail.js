/* The valley: a real-time three.js scene with painted textures baked in Blender.
   Scroll moves a camera up the valley; the camera eases toward the scroll target every frame,
   so motion stays smooth at any scroll speed and frame rate. */
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Blender (x, y, z-up) → three (x, y-up, -y)
const B = (x, y, z) => new THREE.Vector3(x, z, -y);
const SUN = new THREE.Vector3(0.585, 0.669, -0.458).normalize();   // same sun as the Blender bake

// Shared shader additions for the terrain and everything standing on it:
//  - painted close-up detail: a tiling brush/grass texture in world space, strongest near the camera
//  - cloud shadows drifting across the valley, and a shimmer of light on the stream
//  - morning haze: denser low in the valley and with distance, so ridges stack up in soft layers
//  - wind (trees only): instances bend more toward the top, with gusts rolling through the valley
const NOISE = `
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int k = 0; k < 4; k++) { v += a * vnoise(p); p *= 2.03; a *= 0.5; } return v; }
  // cells: x = distance to nearest seed, y = to the second nearest, zw = position of the nearest cell's seed
  vec4 cells(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0; vec2 c1 = vec2(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = vec2(hash12(i + g), hash12(i + g + 17.3)) * 0.85 + 0.075;
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; c1 = i + g + o; } else if (d < d2) { d2 = d; }
    }
    return vec4(sqrt(d1), sqrt(d2), c1);
  }
`;

function paintedShader(detail, uTime, { wind = false, season = null, far = null } = {}) {
  return (sh) => {
    sh.uniforms.detailMap = { value: detail };
    sh.uniforms.uTime = uTime;
    sh.uniforms.uSeason = season || { value: new THREE.Vector4(1, 0, 0, 0) };
    sh.uniforms.uFar = far || { value: 1 };
    let vs = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorld;\nvarying vec3 vNrm;\nuniform float uTime;")
      .replace("#include <project_vertex>", `#include <project_vertex>
        #ifdef USE_INSTANCING
          vWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif
        vNrm = normalize(mat3(modelMatrix) * normal);`);
    if (wind) {
      vs = vs.replace("#include <begin_vertex>", `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3]);
          float ph = ip.x * 0.045 + ip.z * 0.031;
          float gust = 0.5 + 0.5 * sin(ip.x * 0.0035 - ip.z * 0.0028 - uTime * 0.85);
          float bend = (sin(uTime * 1.6 + ph) * 0.03 + gust * gust * 0.07) * transformed.y * transformed.y;
          transformed.x += bend;
          transformed.z += bend * 0.45;
        #endif`);
    }
    sh.vertexShader = vs;
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorld;\nvarying vec3 vNrm;\nuniform sampler2D detailMap;\nuniform float uTime;\nuniform vec4 uSeason;\nuniform float uFar;\n" + NOISE)
      .replace("#include <map_fragment>", `#include <map_fragment>
      #ifdef USE_FOG
        float nearBy = 1.0 - smoothstep(90.0, 1100.0, vFogDepth);
        float d1 = texture2D(detailMap, vWorld.xz / 6.5).r;
        float d2 = texture2D(detailMap, vWorld.xz / 31.0 + vec2(0.37, 0.71)).r;
        float d = mix(d2, d1, 0.55);
        diffuseColor.rgb *= mix(1.0, 0.5 + d, 0.1 + nearBy * 0.55);
        // brush marks in the world: long strokes running down the slope, short across it, and broad
        // patches of warmer and cooler colour, like a painter varying the mix as they go
        // smooth vertex normals (computed at load), so strokes and rock slabs follow the shape, not the triangles
        vec3 nrm = length(vNrm) > 0.1 ? normalize(vNrm) : normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        vec2 down = length(nrm.xz) > 0.08 ? normalize(nrm.xz) : vec2(0.8, 0.6);
        vec2 sp = vec2(dot(vWorld.xz, down), dot(vWorld.xz, vec2(-down.y, down.x)));
        float amp = 1.0 - smoothstep(1800.0 * uFar, 6500.0 * uFar, vFogDepth);
        float sBig = vnoise(sp * vec2(1.0 / 70.0, 1.0 / 11.0));
        float sSmall = vnoise(sp * vec2(1.0 / 22.0, 1.0 / 3.5) + 13.0);
        diffuseColor.rgb *= 1.0 + ((sBig - 0.5) * 0.3 + (sSmall - 0.5) * 0.16) * amp;
        // seen from far above (the opening, the summit) the slopes get broad strokes of their own, so a
        // mountainside reads as painted rather than one flat colour
        float farK = smoothstep(900.0, 3800.0, vFogDepth);
        if (farK > 0.01) {
          float m1 = vnoise(sp * vec2(1.0 / 300.0, 1.0 / 70.0));
          float m2 = vnoise(vWorld.xz / 210.0 + 7.0);
          float m3 = vnoise(sp * vec2(1.0 / 120.0, 1.0 / 26.0) + 3.0);
          vec3 c0 = diffuseColor.rgb;
          vec3 fc = c0 * (1.0 + ((m1 - 0.5) * 0.6 + (m3 - 0.5) * 0.34) * farK);
          fc = mix(fc, fc * mix(vec3(0.84, 0.88, 1.12), vec3(1.14, 1.05, 0.82), m2), 0.7 * farK);   // cool and warm patches
          // woods on the green slopes: dark clumps with a lit edge, the way a painter dabs a forest from afar
          float g = smoothstep(0.004, 0.03, c0.g - max(c0.r, c0.b)) * (1.0 - uSeason.z * 0.6);
          float wood = vnoise(vWorld.xz / 70.0 + 21.0) * 0.65 + vnoise(vWorld.xz / 24.0 + 4.0) * 0.35;
          float clump = smoothstep(0.5, 0.62, wood) * g * farK;
          fc = mix(fc, c0 * vec3(0.5, 0.62, 0.58), clump * 0.75);
          fc += c0 * vec3(0.12, 0.14, 0.04) * smoothstep(0.42, 0.5, wood) * (1.0 - smoothstep(0.5, 0.56, wood)) * g * farK;
          diffuseColor.rgb = fc;
        }
        // rock faces, painted: chunky planes with a lit top and a shaded underside, dark cracks
        // between them and faint bands of strata, warm in the light and cool violet in the shade
        float steep = 1.0 - smoothstep(0.5, 0.74, abs(nrm.y));
        vec3 bc = diffuseColor.rgb;
        float grassy = smoothstep(0.004, 0.03, bc.g - max(bc.r, bc.b));           // green ground keeps its brushwork
        float rockAmp = steep * (1.0 - grassy) * (1.0 - smoothstep(2600.0 * uFar, 8000.0 * uFar, vFogDepth));
        if (rockAmp > 0.01) {
          vec2 across = vec2(-down.y, down.x);
          vec2 q = vec2(dot(vWorld.xz, across), vWorld.y);
          // warp the grid so the slabs are irregular, tall-ish, leaning a little
          q += vec2(vnoise(q / 140.0) - 0.5, vnoise(q / 160.0 + 9.0) - 0.5) * 110.0;
          vec4 big = cells(q / vec2(95.0, 70.0));
          vec4 small = cells(q / vec2(36.0, 28.0) + 3.7);
          float idB = hash12(floor(big.zw * 13.0)), idS = hash12(floor(small.zw * 11.0));
          vec2 lb = q / vec2(95.0, 70.0) - big.zw;
          // each slab is a plane: lit along its upper right, shaded below; smaller chips break it up
          float facet = clamp(0.5 + lb.y * 0.8 + lb.x * 0.35, 0.0, 1.0) * 0.7 + idB * 0.3;
          facet = mix(facet, idS, 0.22);
          float crackB = (1.0 - smoothstep(0.02, 0.07, big.y - big.x)) * step(0.25, idB);
          float crackS = (1.0 - smoothstep(0.015, 0.05, small.y - small.x)) * step(0.62, idS) * 0.6;
          float strata = smoothstep(0.9, 0.985, sin(q.y / 11.0 + vnoise(q / 80.0) * 5.0) * 0.5 + 0.5) * 0.7;
          strata *= 1.0 - smoothstep(0.15, 0.6, fwidth(q.y / 11.0));   // where the bands get finer than a pixel they would alias into ripples
          vec3 lit = bc * vec3(1.2, 1.08, 0.9) + vec3(0.035, 0.025, 0.0);
          vec3 shade = bc * vec3(0.66, 0.68, 0.94);
          vec3 painted = mix(shade, lit, smoothstep(0.3, 0.78, facet));
          painted *= 1.0 - max(crackB, crackS) * 0.5 - strata * 0.18;
          diffuseColor.rgb = mix(bc, painted, rockAmp * 0.85);
        }
        // grassland, painted the same way as the rock but softer: broad turf patches laid with the
        // slope, each a slightly different green with a lit upper edge and a cool shaded underside,
        // soft darker seams between them and a few long strokes of lighter grass
        float grassAmp = grassy * (1.0 - smoothstep(2600.0 * uFar, 8000.0 * uFar, vFogDepth)) * (1.0 - smoothstep(0.85, 0.97, abs(nrm.y)) * 0.5);
        if (grassAmp > 0.01) {
          vec2 across = vec2(-down.y, down.x);
          vec2 q = vec2(dot(vWorld.xz, across), vWorld.y + dot(vWorld.xz, down) * 0.5);
          q += vec2(vnoise(q / 170.0) - 0.5, vnoise(q / 190.0 + 5.0) - 0.5) * 130.0;
          vec4 big = cells(q / vec2(120.0, 60.0));
          float idB = hash12(floor(big.zw * 13.0)), idS = vnoise(q / vec2(40.0, 20.0));
          vec2 lb = q / vec2(120.0, 60.0) - big.zw;
          float facet = clamp(0.5 + lb.y * 0.7 + lb.x * 0.2, 0.0, 1.0) * 0.6 + idB * 0.4;
          facet = mix(facet, idS, 0.25);
          float seam = (1.0 - smoothstep(0.03, 0.12, big.y - big.x)) * step(0.35, idB);
          float blades = smoothstep(0.62, 0.92, vnoise(vec2(dot(vWorld.xz, across) / 3.0, (vWorld.y + dot(vWorld.xz, down)) / 26.0) + idS * 9.0));
          vec3 gc = diffuseColor.rgb;
          vec3 lit = gc * vec3(1.14, 1.1, 0.84) + vec3(0.02, 0.025, 0.0);
          vec3 shade = gc * vec3(0.74, 0.84, 0.98);
          vec3 painted = mix(shade, lit, smoothstep(0.28, 0.8, facet));
          painted *= 1.0 - seam * 0.3;
          painted = mix(painted, gc * vec3(1.25, 1.22, 0.86) + vec3(0.03, 0.03, 0.0), blades * 0.35 * (1.0 - uSeason.z));   // no grass blades through the snow
          diffuseColor.rgb = mix(gc, painted, grassAmp * 0.95);
        }
        // the season: autumn turns the meadows gold, winter lays snow wherever it can settle,
        // spring brings the fresh light green; summer is the painting as it is
        {
          vec3 c0 = diffuseColor.rgb;
          float lum0 = dot(c0, vec3(0.3, 0.59, 0.11));
          vec3 aut = mix(c0 * vec3(1.1, 0.96, 0.82), c0 * vec3(1.55, 0.98, 0.36) + vec3(0.07, 0.025, 0.0), grassy * 0.9);
          vec3 spr = mix(c0, c0 * vec3(1.0, 1.17, 0.8) + vec3(0.0, 0.02, 0.0), grassy * 0.8);
          float settle = max(smoothstep(0.28, 0.55, abs(nrm.y)), grassy * 0.95);   // grassy slopes hold snow too; bare rock stays dark
          float drift = 0.7 + 0.3 * vnoise(vWorld.xz / 55.0);
          float snowT = clamp(settle * drift * 1.15, 0.0, 1.0);
          float lumB = dot(bc, vec3(0.3, 0.59, 0.11));
          #ifdef USE_MAP
            // the baked light only, blurred (mip bias): fine texture would show through the snow as ripples
            lumB = dot(texture2D(map, vMapUv, 4.0).rgb, vec3(0.3, 0.59, 0.11));
          #endif
          vec3 snowC = mix(vec3(0.5, 0.56, 0.78), vec3(0.93, 0.94, 0.97), smoothstep(0.05, 0.4, lumB));   // shade of the baked light
          vec3 win = mix(c0 * vec3(0.8, 0.86, 1.0), snowC, snowT * 0.94);
          diffuseColor.rgb = c0 * uSeason.x + aut * uSeason.y + win * uSeason.z + spr * uSeason.w;
        }
        float patchy = fbm(vWorld.xz / 380.0 + 4.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.16, 1.06, 0.74), smoothstep(0.55, 0.78, patchy) * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.82, 0.96, 1.16), smoothstep(0.42, 0.22, patchy) * 0.5);
        // shadows of clouds sliding over the valley
        float cs = smoothstep(0.5, 0.72, fbm(vWorld.xz / 820.0 + vec2(uTime * 0.016, uTime * 0.006)));
        diffuseColor.rgb *= 1.0 - 0.27 * cs;
        // light dancing on the stream
        vec3 cc = bc;      // the painted ground before the season: blue snow shade must not read as water
        float water = step(0.42, cc.b) * smoothstep(0.16, 0.26, cc.b - cc.r) * step(cc.r, cc.g) * step(vWorld.y, 900.0);
        float sh = 0.5 + 0.5 * sin(vWorld.z * 0.8 + uTime * 3.2 + sin(vWorld.x * 0.6 + uTime) * 2.0);
        diffuseColor.rgb += water * pow(sh, 8.0) * 0.35 * (0.3 + nearBy);
      #endif`)
      .replace("#include <fog_fragment>", `#ifdef USE_FOG
      // seen from above (uFar > 1) the air is clearer, so the painted slopes stay readable
      float clear = clamp(uFar - 1.0, 0.0, 1.0);
      float fogFactor = smoothstep(fogNear, fogFar * (1.0 + clear * 0.6), vFogDepth);
      float low = exp(-max(vWorld.y - 40.0, 0.0) / 230.0);
      float haze = low * smoothstep(300.0, 2200.0, vFogDepth) * 0.42 * (1.0 - clear * 0.55);
      fogFactor = max(fogFactor, haze);
      // aerial perspective like a painter: middle distance turns cool blue-violet, the far ridges pale
      vec3 airC = mix(vec3(0.3, 0.38, 0.6), fogColor, smoothstep(2500.0, 9000.0, vFogDepth));
      gl_FragColor.rgb = mix(gl_FragColor.rgb, airC, fogFactor);
    #endif`);
  };
}

// Give the browser a frame between heavy loading steps, so the opening keeps animating instead of
// stalling for one long block (the timeout keeps loading going in a background tab).
const breathe = () => new Promise((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(go); setTimeout(go, 60); });

// level 0 only for fast graphics; most machines start at 1 and the timing decides from there
const QUALITY = [
  { R: 4, scale: 1, dpr: 2 },
  { R: 3, scale: 1, dpr: 1.5 },
  { R: 3, scale: 0.8, dpr: 1.25 },
  { R: 2, scale: 0.68, dpr: 1 },
  { R: 2, scale: 0.56, dpr: 1 },
  { R: 2, scale: 0.46, dpr: 1 },
  { R: 2, scale: 0.38, dpr: 1 },
];
const TAPS = { 2: 13, 3: 29, 4: 49 };   // brush samples inside the disc
const qCost = (l) => QUALITY[l].scale ** 2 * (0.4 + 0.6 * TAPS[QUALITY[l].R] / 49);

export class Valley {
  constructor(canvas, { onProgress } = {}) {
    this.canvas = canvas;
    this.onProgress = onProgress || (() => {});
    this.target = 0;          // where scroll wants the camera (0..1 along the trail)
    this.t = 0;               // where the camera is
    this.intro = 1;           // 1 = high above the clouds, 0 = at the trailhead (set by the opening)
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.clock = new THREE.Clock();
    this.uTime = { value: 0 };
    // seasons: weights for (summer, autumn, winter, spring), eased toward the target every frame
    this.uSeason = { value: new THREE.Vector4(1, 0, 0, 0) };
    this.uFar = { value: 1 };          // how far the painted detail reaches: further while seen from above
    this.seasonTarget = new THREE.Vector4(1, 0, 0, 0);
    this.summit = 0;          // 1 = standing on the top, looking back down the valley
  }

  async load(base = "assets/valley/") {
    // No real graphics card (software rendering: SwiftShader, llvmpipe, "Basic Render", or a browser that
    // refuses a context without a major performance caveat): every frame would run on the CPU and freeze
    // the page, so draw the plain valley at a low resolution, without the painting pass.
    this.software = /[?&]gpu=soft/.test(location.search) || (() => {
      try {
        const c = document.createElement("canvas");
        const o = { failIfMajorPerformanceCaveat: true };
        const gl = c.getContext("webgl2", o) || c.getContext("webgl", o);
        if (!gl) return !!(c.getContext("webgl2") || c.getContext("webgl"));   // works, but only the slow way
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext();
        return /swiftshader|llvmpipe|lavapipe|softpipe|software|basic render/i.test(name);
      } catch { return false; }
    })();
    const paintWanted = !this.software && !/[?&]paint=0/.test(location.search);
    // with the painting pass the scene goes through a render target, so canvas MSAA would only cost time
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: !paintWanted, powerPreference: "high-performance" });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    this.dpr = this.software ? 0.6 : Math.min(devicePixelRatio || 1, 2);
    r.setPixelRatio(this.dpr);

    const scene = this.scene = new THREE.Scene();
    const HORIZON = new THREE.Color("#d9e4ee");
    scene.fog = new THREE.Fog(HORIZON.clone(), 900, 13000);
    this.fogBase = HORIZON.clone();
    this.fogWinter = new THREE.Color("#e6ecf3");
    this.camera = new THREE.PerspectiveCamera(42, 1, 5, 40000);

    // the painting pass works in CSS pixels, so 4K textures only pay off on really large screens
    // and phones, which paint at ~400 CSS px across, are just as well served by 1K
    const mobile = /Mobi|Android/i.test(navigator.userAgent);
    const big = Math.max(innerWidth, innerHeight) > 2600 && !mobile;   // a 1920 px window paints fine from 2K (saves ~4 MB)
    const size = this.software ? "1k" : big ? "4k" : mobile || Math.max(innerWidth, innerHeight) < 900 ? "1k" : "2k";

    let done = 0;
    const total = 10;                       // 9 files + compiling the shaders
    const tick = () => this.onProgress(++done / total);

    // Everything is requested at once: the terrain, the camera path, the textures and the trees. The
    // textures used to wait for the terrain, which held the opening up by seconds on a slow line.
    const treesBuf = fetch(base + "trees-q.bin").then((x) => x.arrayBuffer());
    const loader = new THREE.TextureLoader();
    const maxAniso = r.capabilities.getMaxAnisotropy();
    const tex = (name) => loader.loadAsync(`${base}${name}-${size}.webp`).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.flipY = false;                       // glTF UV convention
      t.anisotropy = Math.min(8, maxAniso);  // keeps slopes crisp at grazing angles
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      tick();
      return t;
    });
    const names = ["near0", "near1", "near2", "near3", "far"];
    // the terrain is quantised (KHR_mesh_quantization: int16 positions, uint16 UVs), 2 cm steps up close,
    // and meshopt-compressed (gltfpack -cc -kn -km -kv -vp 16 -vtf; float UVs, since the maps are assigned here and a quantised UV range would be lost): ~50 % fewer bytes, decoded in WebAssembly
    const [gltf, cam, maps, detail] = await Promise.all([
      new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(base + "valley-m.glb").then((g) => { tick(); return g; }),
      fetch(base + "camera.json").then((x) => x.json()).then((j) => { tick(); return j; }),
      Promise.all(names.map(async (n) => [n, await tex(n)])).then(Object.fromEntries),
      loader.loadAsync(base + "detail.webp").then((t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.colorSpace = THREE.NoColorSpace;
        t.anisotropy = Math.min(8, maxAniso);
        tick();
        return t;
      }),
    ]);
    const shader = paintedShader(detail, this.uTime, { season: this.uSeason, far: this.uFar });
    this.detail = detail;

    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const next = mats.map((m) => {
        const mat = new THREE.MeshBasicMaterial({ map: maps[m.name] || null, color: maps[m.name] ? 0xffffff : 0x7a9c6a, fog: true });
        mat.onBeforeCompile = shader;
        return mat;
      });
      o.material = Array.isArray(o.material) ? next : next[0];
    });
    scene.add(gltf.scene);
    await breathe();

    this.buildSky(HORIZON);
    this.buildClouds();
    await breathe();
    this.buildPath(cam);
    this.buildLife(cam);
    await this.buildTrees(treesBuf).then(tick);
    await breathe();
    this.buildMotes();
    this.buildPaint();
    this.resize();
    addEventListener("resize", () => this.resize());
    await this.warmUp();
    this.ready = true;
    await this.pickQuality();
    tick();
  }

  // Quality ladder: brush samples, painting resolution (share of CSS pixels) and canvas pixel ratio.
  // The painting pass costs per pixel, so slower graphics paint at a lower resolution; the strokes are
  // soft anyway and the result is stretched onto the canvas, so it still reads as a painting.
  setQuality(level) {
    const Q = QUALITY[level];
    this.qLevel = level;
    this.dpr = this.software ? 0.6 : Math.min(devicePixelRatio || 1, Q.dpr);
    this.renderer.setPixelRatio(this.dpr);
    if (this.paintOn) {
      this.paintScale = Q.scale;
      this.brush = this.baseBrush * Q.scale;
      if (Q.R !== this.paintR || !this.akfMat) {
        this.paintR = Q.R;
        if (this.akfMat) this.akfMat.dispose();
        this.akfMat = this.makePaintMat(this.paintR);
      }
      this.akfMat.uniforms.uBrush.value = this.brush;
      if (this.finishMat) this.finishMat.uniforms.uBrushPx.value = this.brush;
    }
    this.resize();
    this.frames = 0; this.frameEma = undefined;
  }

  // Time a few real frames while the opening still covers the page and pick the level that fits about
  // 7 ms of GPU time. Reading one pixel back makes the CPU wait for the GPU, so the wall time is honest.
  async pickQuality() {
    const small = Math.min(innerWidth, innerHeight) < 700 || /Mobi|Android/i.test(navigator.userAgent);
    let level = /[?&]q=(\d)/.test(location.search) ? +RegExp.$1 : 1;
    this.setQuality(level);
    if (!this.paintOn || /[?&]q=\d/.test(location.search)) return;
    // read from the painted picture, not the canvas: reading the canvas also waits for the display
    const px = new Uint16Array(4);
    const sync = () => this.renderer.readRenderTargetPixels(this.paintOut, 0, 0, 1, 1, px);
    // the page's own loop stays off the GPU meanwhile, so only these frames are timed
    const time = async () => {
      this.render(true); sync();                   // compiles anything new, not counted
      await breathe();
      // frames back to back, one wait at the end: the GPU's throughput, not the round trip.
      // Slow graphics get fewer frames, so the test never holds the opening up for long.
      sync(); let t0 = performance.now(); this.render(true); sync();
      const first = performance.now() - t0;
      if (first > 40) return first;
      const runs = [];
      for (let i = 0; i < 3; i++) {
        await breathe();
        sync(); t0 = performance.now();
        for (let k = 0; k < 4; k++) this.render(true);
        sync(); runs.push((performance.now() - t0) / 4);
      }
      return runs.sort((a, b) => a - b)[1];        // the middle one: steady, not lucky
    };
    this.benching = true;
    const BUDGET = 8;
    for (let tries = 0; tries < 4; tries++) {
      const ms = await time();
      this.benchMs = ms;
      if (tries === 0 && !small && ms < BUDGET * 0.5) { level = 0; this.setQuality(0); continue; }
      if (ms <= BUDGET || level >= QUALITY.length - 1) break;
      // about a fifth of a frame is the scene itself; the rest is the painting, which scales with the
      // painted pixels and the brush samples: jump straight to the level that should fit
      const est = (l) => ms * (0.2 + 0.8 * qCost(l) / qCost(level));
      let next = level + 1;
      while (next < QUALITY.length - 1 && est(next) > BUDGET) next++;
      level = next;
      this.setQuality(level);
    }
    if (level === 0 && this.benchMs > BUDGET) this.setQuality(1);
    this.benching = false;
  }

  // Compile every shader and upload every texture while the opening is still on screen, so the first
  // frames of the dive do not stall. compileAsync lets the GPU driver compile in parallel where it can.
  async warmUp() {
    const r = this.renderer;
    try {
      const texs = new Set();
      this.scene.traverse((o) => {
        for (const m of [].concat(o.material || [])) {
          for (const k of ["map", "alphaMap"]) if (m[k]) texs.add(m[k]);
          if (m.uniforms && m.uniforms.map && m.uniforms.map.value) texs.add(m.uniforms.map.value);
        }
      });
      if (this.detail) texs.add(this.detail);
      for (const t of texs) { r.initTexture(t); if ((t.image && t.image.width || 0) >= 1024) await breathe(); }   // one big upload per frame
      r.setRenderTarget(this.paintRT || null);
      await r.compileAsync(this.scene, this.camera);
      if (this.paintOn) {
        const q = this.paintQuad, steps = [[this.tensorMat, this.rtA], [this.blurH, this.rtB], [this.akfMat, this.rtC], [this.finishMat, this.rtB], [this.softMat, this.rtA], [this.blitMat, null]];
        for (const [mat, target] of steps) { q.material = mat; r.setRenderTarget(target); await r.compileAsync(this.paintScene, this.paintCam); }
      }
      r.setRenderTarget(null);
      if (this.lateScene) await r.compileAsync(this.lateScene, this.camera);
    } catch (e) { /* older drivers: the first frame compiles instead */ }
    r.setRenderTarget(null);
  }

  /* ---------------------------------------------------------------- sky: painted gradient dome */
  buildSky(horizon) {
    const g = new THREE.SphereGeometry(30000, 48, 24);
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        zenith: { value: new THREE.Color("#6ea5dc") },
        mid: { value: new THREE.Color("#b8d4ec") },
        horizon: { value: horizon },
        warm: { value: new THREE.Color("#f6dccd") },
        sunDir: { value: new THREE.Vector3(0.585, 0.669, -0.458).normalize() },  // same sun as the bake
        uSeason: this.uSeason,
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `
        uniform vec3 zenith, mid, horizon, warm, sunDir; uniform vec4 uSeason; varying vec3 vDir;
        float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
        float n(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
                     mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
        void main(){
          float y = clamp(vDir.y, -0.2, 1.0);
          // brushy bands: the gradient wanders a little, like a wash of paint
          float wob = (n(vDir * 6.0) - 0.5) * 0.06 + (n(vDir * 22.0) - 0.5) * 0.015;
          float t = clamp(y + wob, 0.0, 1.0);
          vec3 c = mix(horizon, mid, smoothstep(0.0, 0.18, t));
          c = mix(c, zenith, smoothstep(0.18, 0.75, t));
          // long horizontal brush strokes and a slow drift of hue across the wash
          float streak = n(vec3(vDir.x * 3.0, vDir.y * 70.0, vDir.z * 3.0)) * 0.6 + n(vec3(vDir.x * 9.0, vDir.y * 160.0, vDir.z * 9.0)) * 0.4;
          c *= 0.965 + streak * 0.07;
          float hue = n(vDir * 2.2);
          c = mix(c, c * vec3(0.94, 0.95, 1.08), smoothstep(0.45, 0.8, hue) * 0.7 * smoothstep(0.1, 0.6, t));
          c = mix(c, c * vec3(1.05, 1.02, 0.94), smoothstep(0.55, 0.2, hue) * 0.5 * (1.0 - smoothstep(0.0, 0.4, t)));
          // warm glow low on the horizon under the sun
          float az = max(dot(normalize(vec3(vDir.x, 0.0, vDir.z)), normalize(vec3(sunDir.x, 0.0, sunDir.z))), 0.0);
          c = mix(c, warm, pow(az, 3.0) * 0.6 * (1.0 - smoothstep(0.0, 0.3, t)));
          // a peach band of haze all along the horizon, and the sun: a wide warm glow round a soft disc
          c = mix(c, mix(warm, horizon, 0.35), 0.32 * (1.0 - smoothstep(0.0, 0.12, t)));
          float sd = max(dot(normalize(vDir), sunDir), 0.0);
          c += vec3(1.0, 0.86, 0.62) * (pow(sd, 10.0) * 0.22 + pow(sd, 90.0) * 0.3) + vec3(1.0, 0.97, 0.88) * smoothstep(0.9975, 0.9986, sd) * 0.6;
          // winter: a paler, colder sky; autumn: a warmer, hazier one
          c = mix(c, mix(c, vec3(0.8, 0.85, 0.92), 0.45), uSeason.z);
          c = mix(c, c * vec3(1.04, 0.99, 0.9) + vec3(0.03, 0.02, 0.0), uSeason.y);
          // the gradient is authored as display colour: store it linear so it survives the paint pass
          gl_FragColor = vec4(pow(c, vec3(2.2)), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(g, m);
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
  }

  /* ---------------------------------------------------------------- clouds: soft painted sprites */
  cloudTexture(seed, sea = false) {
    // a painted cumulus: a heap of rounded tops on a flat base, lit warm from above-right,
    // a cool lavender belly with a crisp edge, brush dabs along the outline.
    // Painted twice with the same strokes: once in colour on an opaque canvas, once as a white
    // mask for alpha, so the filtered edge never picks up black from transparent pixels.
    const W = 512, H = 256;
    const paint = (mask) => {
      const c = document.createElement("canvas");
      c.width = W; c.height = H;
      const g = c.getContext("2d");
      g.fillStyle = mask ? "#000" : "rgb(232,228,242)"; g.fillRect(0, 0, W, H);
      const col = (rgb, a = 1) => (mask ? `rgba(255,255,255,${a})` : `rgba(${rgb},${mask ? a : 1})`);
      let s = seed * 9301 + 49297;
      const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
      const baseY = 190 + rnd() * 20;
      const puffs = [];
      const n = 6 + Math.floor(rnd() * 4);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const x = 70 + t * 372 + (rnd() - 0.5) * 30;
        const r = (34 + rnd() * 30) * (1 - Math.abs(t - 0.5) * 0.9) + 14;
        puffs.push({ x, y: sea ? 128 + (rnd() - 0.5) * 40 : baseY - r * (0.55 + rnd() * 0.5), r: sea ? r * 1.25 : r });
      }
      g.save();
      g.beginPath();
      for (const p of puffs) { g.moveTo(p.x + p.r, p.y); g.arc(p.x, p.y, p.r, 0, Math.PI * 2); }
      if (!sea) g.roundRect(puffs[0].x - 10, baseY - 34, puffs[puffs.length - 1].x - puffs[0].x + 20, 34, [0, 0, 22, 22]);
      g.clip();
      g.fillStyle = col("196,192,222"); g.fillRect(0, 0, W, H);                 // cool belly
      if (!mask) {
        g.fillStyle = "rgb(255,250,242)";                                       // lit body, nudged up and right
        g.beginPath();
        for (const p of puffs) { g.moveTo(p.x + 6 + p.r * 0.92, p.y - 8); g.arc(p.x + 6, p.y - 8, p.r * 0.92, 0, Math.PI * 2); }
        g.fill();
        for (let i = 0; i < 160; i++) {                                         // mid tones brushed sideways
          const x = 40 + rnd() * 430, y = baseY - 10 - rnd() * 70;
          g.strokeStyle = rnd() < 0.5 ? "rgba(232,226,238,0.55)" : "rgba(214,210,232,0.5)";
          g.lineWidth = 3 + rnd() * 5; g.lineCap = "round";
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + 12 + rnd() * 24, y + (rnd() - 0.5) * 4); g.stroke();
        }
        if (!sea) { g.fillStyle = "rgba(170,166,204,0.9)"; g.fillRect(0, baseY - 12, W, 14); }   // crisp shadow along the flat base
      } else {
        for (let i = 0; i < 160 * 6; i++) rnd();                               // keep the random sequence in step
      }
      g.restore();
      for (const p of puffs) {                                                  // ragged brushed outline
        for (let k = 0; k < 18; k++) {
          const a = -Math.PI * (0.05 + rnd() * 0.9);
          const x = p.x + Math.cos(a) * p.r, y = p.y + Math.sin(a) * p.r;
          const light = rnd() < 0.6;
          g.fillStyle = mask ? "rgba(255,255,255,0.9)" : light ? "rgb(255,250,242)" : "rgb(236,232,244)";
          g.beginPath(); g.ellipse(x, y, 3 + rnd() * 6, 2 + rnd() * 4, a, 0, Math.PI * 2); g.fill();
        }
      }
      return c;
    };
    const map = new THREE.CanvasTexture(paint(false));
    map.colorSpace = THREE.SRGBColorSpace;
    const alpha = new THREE.CanvasTexture(paint(true));
    return { map, alpha };
  }

  buildClouds() {
    const texs = [1, 2, 3, 4].map((k) => this.cloudTexture(k));
    const seaTexs = [5, 6, 7, 8].map((k) => this.cloudTexture(k, true));   // seen from above: round, lit on top
    this.clouds = new THREE.Group();
    let s = 7;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const add = (x, y, z, w, op, sea = false) => {
      const tx = (sea ? seaTexs : texs)[Math.floor(rnd() * 4)];
      const m = new THREE.SpriteMaterial({ map: tx.map, alphaMap: tx.alpha, transparent: true, depthWrite: false, opacity: op, fog: true });
      const sp = new THREE.Sprite(m);
      sp.position.set(x, y, z);
      sp.scale.set(w, w * 0.5, 1);
      sp.userData.drift = 4 + rnd() * 10;
      sp.userData.sea = sea; sp.userData.op = op;
      this.clouds.add(sp);
    };
    // a sea of cloud above the valley for the opening dive, thinning out over the ridges
    for (let i = 0; i < 70; i++) add((rnd() - 0.5) * 5200, 1900 + rnd() * 500, -(-900 + rnd() * 5200), 700 + rnd() * 900, 0.92, true);
    // a few loose clouds hanging around the peaks
    for (let i = 0; i < 26; i++) add((rnd() - 0.5) * 7000, 1300 + rnd() * 1300, -(rnd() * 8000 - 1000), 500 + rnd() * 700, 0.85);
    this.scene.add(this.clouds);
  }

  /* ---------------------------------------------------------------- camera path */
  // precomputed in Blender (valley.py): checked against the terrain so it never clips a slope
  buildPath(cam) {
    const toV = (p) => B(p[0], p[1], p[2]);
    this.posCurve = new THREE.CatmullRomCurve3(cam.pos.map(toV), false, "centripetal");
    this.lookCurve = new THREE.CatmullRomCurve3(cam.look.map(toV), false, "centripetal");
    this.introPos = toV(cam.intro_pos);
    this.introLook = toV(cam.intro_look);
    // the summit: just above the top, looking back down the whole valley you came up
    this.summitPos = B(-77.3, 3930, 2010);
    this.summitLook = B(-60, 1500, 520);
  }

  /* ---------------------------------------------------------------- life: valley mist + birds */
  buildLife(cam) {
    let s = 11;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    // a few birds circling over the valley, wings beating now and then
    const c = document.createElement("canvas");
    c.width = 128; c.height = 64;
    const g = c.getContext("2d");
    g.strokeStyle = "#3b3f58"; g.lineWidth = 7; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(10, 30); g.quadraticCurveTo(38, 8, 64, 34); g.quadraticCurveTo(90, 8, 118, 30); g.stroke();
    const birdTex = new THREE.CanvasTexture(c);
    birdTex.colorSpace = THREE.SRGBColorSpace;
    this.birds = [];
    for (let i = 0; i < 9; i++) {
      const anchor = cam.pos[Math.floor(8 + rnd() * 70)];
      const sideways = (rnd() < 0.5 ? -1 : 1) * (140 + rnd() * 160);   // beside the flight line, never in it
      const m = new THREE.SpriteMaterial({ map: birdTex, transparent: true, depthWrite: false, fog: true });
      const sp = new THREE.Sprite(m);
      sp.userData = { c: B(anchor[0] + sideways, anchor[1] + 200 + rnd() * 300, anchor[2] - 40 + rnd() * 80), r: 40 + rnd() * 90,
                      w: (0.18 + rnd() * 0.2) * (rnd() < 0.5 ? -1 : 1), ph: rnd() * 6.28, size: 9 + rnd() * 6 };
      this.scene.add(sp);
      this.birds.push(sp);
    }
  }

  /* ---------------------------------------------------------------- painted spruces */
  // Each tree is a flat card that always faces the camera, carrying a spruce painted with brush
  // strokes (drooping branch tiers, a lit side and a shadow side). Painted on a canvas at load,
  // so there are no texture files. Positions and colours come from Blender (scatter.py): trees
  // stand where the painting has forest and take the colour of the ground beneath them.
  paintTreeAtlas() {
    // Six trees painted with dabs of a brush: four spruces (slender, regular, broad, broken-topped)
    // and two rounder mountain pines. R = value (shade → light), G − R = a cool rim of sky light.
    const V = 6, W = 192, H = 384;
    const c = document.createElement("canvas");
    c.width = W * V; c.height = H;
    const g = c.getContext("2d");
    let s = 4242;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const col = (v, rim = 0, a = 1) => { const r = Math.round(v * 255); return `rgba(${r},${Math.round(Math.min(1, v + rim) * 255)},${r},${a})`; };
    const dab = (x, y, rx, ry, ang, v, rim = 0, a = 1) => {
      g.fillStyle = col(v, rim, a);
      g.beginPath(); g.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2); g.fill();
    };
    const spruce = (ox, kind) => {
      const cx = ox + W / 2, top = 14 + rnd() * 8, base = H - 30;
      const maxW = W * [0.3, 0.38, 0.46, 0.38][kind];
      const tiers = [17, 15, 13, 14][kind];
      const lean = (rnd() - 0.5) * 8;
      const wAt = (t) => maxW * (0.05 + 0.95 * Math.pow(t, 0.92));
      // ground shadow and trunk
      dab(cx + 6, H - 22, maxW * 0.8, 9, 0, 0.1, 0, 0.9);
      g.strokeStyle = col(0.1); g.lineWidth = 8; g.lineCap = "round";
      g.beginPath(); g.moveTo(cx, base - 40); g.lineTo(cx + 1, H - 20); g.stroke();
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < tiers; i++) {
          const t = (i + 0.4) / tiers;
          if (kind === 3 && t < 0.16) continue;                       // broken top: a bare stem, then branches
          const y = top + t * (base - top), w = wAt(t) * (0.85 + rnd() * 0.3);
          const stemX = cx + lean * (1 - t);
          for (const side of [-1, 1]) {
            const n = Math.max(3, Math.round(w / 6));
            for (let k = 0; k < n; k++) {
              const u = (k + rnd() * 0.6) / n;                         // along the branch, stem → tip
              const x = stemX + side * u * w, yy = y + Math.pow(u, 1.5) * (10 + w * 0.2) + (rnd() - 0.5) * 4;
              const rx = 6 + (1 - u) * 5 + rnd() * 3, ry = 3 + rnd() * 2.5, ang = side * (0.25 + u * 0.35);
              if (pass === 0) dab(x, yy, rx + 1.5, ry + 1.5, ang, 0.2 + rnd() * 0.06);                       // dark mass
              else if (pass === 1 && (side > 0 || u < 0.45) && rnd() < 0.8) dab(x, yy - 2, rx * 0.8, ry * 0.8, ang, 0.42 + side * 0.08 + rnd() * 0.08);
              else if (pass === 2) {
                if (side > 0 && u > 0.35 && rnd() < 0.62) dab(x + 1, yy - 3, rx * 0.6, ry * 0.65, ang, 0.84 + rnd() * 0.12);  // sunlit tips
                if (side < 0 && u > 0.6 && rnd() < 0.3) dab(x, yy - 2, rx * 0.5, ry * 0.5, ang, 0.3, 0.45);                 // cool sky rim
              }
            }
          }
        }
      }
      // snow lying on top of each branch: written into the blue channel only, so the
      // shader can show it in winter and ignore it the rest of the year
      g.globalCompositeOperation = "lighter";
      for (let i = 1; i < tiers; i++) {
        const t = (i + 0.4) / tiers;
        if (kind === 3 && t < 0.16) continue;
        const y = top + t * (base - top), w = wAt(t);
        const stemX = cx + lean * (1 - t);
        for (const side of [-1, 1]) {
          const n = Math.max(3, Math.round(w / 7));
          for (let k = 0; k < n; k++) {
            if (rnd() > 0.9) continue;
            const u = (k + 0.3 + rnd() * 0.5) / n;
            const x = stemX + side * u * w * 0.95, yy = y + Math.pow(u, 1.5) * (10 + w * 0.2) - 4;
            g.fillStyle = `rgba(0,0,255,${0.75 + rnd() * 0.25})`;
            g.beginPath(); g.ellipse(x, yy, 9 + (1 - u) * 5, 4 + rnd() * 2, side * (0.25 + u * 0.35), 0, Math.PI * 2); g.fill();
          }
        }
      }
      g.fillStyle = "rgba(0,0,255,0.9)";
      g.beginPath(); g.ellipse(cx + lean, top + 6, 5, 9, 0, 0, Math.PI * 2); g.fill();
      g.globalCompositeOperation = "source-over";
      // shade tucked under each tier, so the branches read as layers
      for (let i = 2; i < tiers; i += 1) {
        const t = (i + 0.4) / tiers, y = top + t * (base - top) + 8, w = wAt(t) * 0.7;
        g.strokeStyle = col(0.12, 0, 0.75); g.lineWidth = 3 + t * 3; g.lineCap = "round";
        g.beginPath(); g.moveTo(cx - w, y + w * 0.18); g.quadraticCurveTo(cx - w * 0.2, y + 6, cx + w * 0.35, y + w * 0.1); g.stroke();
      }
      g.strokeStyle = col(0.45); g.lineWidth = 3;
      g.beginPath(); g.moveTo(cx + lean, top - 10); g.lineTo(cx + lean * 0.9, top + 20); g.stroke();
    };
    const pine = (ox) => {
      const cx = ox + W / 2;
      dab(cx + 6, H - 22, W * 0.32, 9, 0, 0.1, 0, 0.9);
      g.strokeStyle = col(0.12); g.lineWidth = 10; g.lineCap = "round";
      g.beginPath(); g.moveTo(cx, H - 20); g.quadraticCurveTo(cx - 8, H * 0.6, cx + 4, H * 0.42); g.stroke();
      // a few rounded clumps of needles, each painted dark → mid → light from the upper right
      const clumps = Array.from({ length: 6 + Math.floor(rnd() * 3) }, () => ({
        x: cx + (rnd() - 0.5) * W * 0.55, y: H * (0.22 + rnd() * 0.42), r: 26 + rnd() * 22,
      }));
      for (let pass = 0; pass < 3; pass++) for (const k of clumps) {
        for (let j = 0; j < 22; j++) {
          const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * k.r;
          const x = k.x + Math.cos(a) * d, y = k.y + Math.sin(a) * d * 0.7;
          const lit = (Math.cos(a) * 0.6 - Math.sin(a) * 0.8) * (d / k.r);     // upper right of the clump
          if (pass === 0) dab(x, y, 9, 6, rnd() * 3, 0.2);
          else if (pass === 1 && lit > -0.2) dab(x, y - 2, 7, 4.5, rnd() * 3, 0.42 + lit * 0.12);
          else if (pass === 2 && lit > 0.45 && rnd() < 0.5) dab(x, y - 3, 5, 3, rnd() * 3, 0.82);
        }
      }
      g.globalCompositeOperation = "lighter";
      for (const k of clumps) for (let j = 0; j < 14; j++) {
        const a = -Math.PI * (0.15 + rnd() * 0.7), d = k.r * (0.55 + rnd() * 0.4);
        g.fillStyle = `rgba(0,0,255,${0.7 + rnd() * 0.3})`;
        g.beginPath(); g.ellipse(k.x + Math.cos(a) * d, k.y + Math.sin(a) * d * 0.7, 7, 3.5, rnd() * 0.6 - 0.3, 0, Math.PI * 2); g.fill();
      }
      g.globalCompositeOperation = "source-over";
    };
    for (let k = 0; k < V; k++) (k < 4 ? spruce(k * W, k) : pine(k * W));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 4;
    return { tex, variants: V };
  }

  async buildTrees(bufP) {
    // packed: count, then x/y/z as int16 (1/8 m), height as a byte (12 + h/14 m), ground colour as bytes
    const buf = await bufP;
    const n = new Uint32Array(buf, 0, 1)[0];
    const P = new Int16Array(buf, 4, n * 3), U = new Uint8Array(buf, 4 + n * 6, n * 4);
    const small = Math.min(innerWidth, innerHeight) < 700 || /Mobi|Android/i.test(navigator.userAgent);
    const every = small ? 2 : 1;
    const count = Math.floor(n / every);
    const { tex, variants } = this.paintTreeAtlas();

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const iPos = new Float32Array(count * 3), iH = new Float32Array(count), iCol = new Float32Array(count * 3), iVar = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const k = i * every;
      const p = B(P[k] / 8, P[n + k] / 8, P[2 * n + k] / 8);
      iPos[i * 3] = p.x; iPos[i * 3 + 1] = p.y; iPos[i * 3 + 2] = p.z;
      iH[i] = (12 + U[k] / 14) * 1.35;          // a little larger than life, so they read as trees from the air
      // the ground's own colour, a shade deeper and greener (display colour; linearised in the shader)
      iCol[i * 3] = Math.min(1, U[n + k] / 255 * 0.95 + 0.02);
      iCol[i * 3 + 1] = Math.min(1, U[2 * n + k] / 255 * 1.08 + 0.04);
      iCol[i * 3 + 2] = Math.min(1, U[3 * n + k] / 255 * 1.0 + 0.04);
      const h1 = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1, h2 = Math.abs(Math.sin(i * 78.233) * 12543.123) % 1;
      iVar[i] = h1 < 0.1 ? 4 + Math.floor(h2 * 2) : Math.floor(h2 * 4);          // mostly spruces, now and then a pine
      iH[i] *= 0.8 + h2 * 0.45 * (iVar[i] >= 4 ? 0.6 : 1);
    }
    geo.setAttribute("iPos", new THREE.InstancedBufferAttribute(iPos, 3));
    geo.setAttribute("iH", new THREE.InstancedBufferAttribute(iH, 1));
    geo.setAttribute("iCol", new THREE.InstancedBufferAttribute(iCol, 3));
    geo.setAttribute("iVar", new THREE.InstancedBufferAttribute(iVar, 1));
    geo.instanceCount = count;

    this.treeMat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        map: { value: tex }, uTime: this.uTime, uSunSide: { value: 1 }, uVariants: { value: variants }, uSeason: this.uSeason,
      }]),
      vertexShader: `
        attribute vec3 iPos; attribute float iH; attribute vec3 iCol; attribute float iVar;
        uniform float uTime, uSunSide, uVariants;
        varying vec2 vUv; varying vec3 vCol; varying vec3 vWorld; varying float vShade;
        #include <fog_pars_vertex>
        void main() {
          vec3 toCam = cameraPosition - iPos; toCam.y = 0.0;
          vec3 f = normalize(toCam + vec3(1e-4, 0.0, 0.0));
          vec3 right = vec3(f.z, 0.0, -f.x);
          vec2 q = position.xy;
          float w = iH * 0.6;
          vec3 p = iPos + right * q.x * w + vec3(0.0, q.y * iH - iH * 0.03, 0.0);
          // wind: the top sways, gusts roll through the valley
          float ph = iPos.x * 0.045 + iPos.z * 0.031;
          float gust = 0.5 + 0.5 * sin(iPos.x * 0.0035 - iPos.z * 0.0028 - uTime * 0.85);
          float bend = (sin(uTime * 1.6 + ph) * 0.03 + gust * gust * 0.07) * q.y * q.y * iH;
          p += vec3(bend, 0.0, bend * 0.45);
          vUv = vec2((iVar + 0.5 + q.x * uSunSide) / uVariants, q.y);
          vCol = pow(iCol, vec3(2.2));
          vWorld = p;
          vShade = fract(sin(dot(iPos.xz, vec2(12.9898, 78.233))) * 43758.5453);
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform float uTime; uniform vec4 uSeason;
        varying vec2 vUv; varying vec3 vCol; varying vec3 vWorld; varying float vShade;
        #include <fog_pars_fragment>
        ${NOISE}
        void main() {
          vec4 t = texture2D(map, vUv);
          // keep the silhouette solid in the distance: mipmaps would thin the alpha out
          vec2 sz = vec2(textureSize(map, 0));
          float lod = log2(max(length(dFdx(vUv * sz)), length(dFdy(vUv * sz))));
          float a = t.a * (1.0 + max(lod, 0.0) * 0.35);
          if (a < 0.5) discard;
          float v = t.r, rim = clamp(t.g - t.r, 0.0, 1.0);
          // each tree mixes its own green: some yellower, some bluer; whole stands run darker or lighter
          vec3 tint = mix(vec3(1.08, 1.02, 0.78), vec3(0.84, 0.96, 1.12), vShade);
          float stand = 0.82 + 0.32 * fbm(vWorld.xz / 520.0);
          vec3 base = vCol * tint * stand * (0.72 + vShade * 0.22);
          // now and then a larch turning gold among the spruces
          float larch = step(0.965 - uSeason.y * 0.3, fract(vShade * 37.13));   // autumn: many more larches turn
          float groundLum = dot(vCol, vec3(0.3, 0.59, 0.11));               // takes the light of where it stands
          base = mix(base, vec3(0.42, 0.3, 0.07) * clamp(groundLum * 2.6, 0.35, 1.1), larch * 0.75);
          vec3 shadow = base * vec3(0.3, 0.38, 0.52);                        // cool, blue-green shade
          vec3 lit = base * vec3(1.45, 1.35, 0.8) + vec3(0.04, 0.035, 0.0);  // warm sunlit needles
          vec3 col = mix(shadow, base * 0.85, smoothstep(0.2, 0.55, v));
          col = mix(col, lit, smoothstep(0.66, 0.86, v));
          col = mix(col, base * vec3(0.7, 0.85, 1.25) + vec3(0.02, 0.03, 0.06), rim * 0.8);   // cool light from the sky
          // winter: snow caught on the upper branches; spring: light new growth on the tips
          float snowMask = clamp((t.b - t.r) * 1.6, 0.0, 1.0);
          vec3 snowCol = mix(vec3(0.5, 0.56, 0.76), vec3(0.95, 0.96, 0.99), smoothstep(0.15, 0.75, v + 0.25));   // blue in shade, white in sun
          vec3 winterTree = mix(col * vec3(0.55, 0.66, 0.8), snowCol, max(snowMask * 0.95, smoothstep(0.6, 0.88, v) * 0.4));   // dark needles, white caps
          col = mix(col, winterTree, uSeason.z);
          col = mix(col, col * vec3(1.05, 1.22, 0.82), smoothstep(0.6, 0.9, v) * uSeason.w);
          float cs = smoothstep(0.5, 0.72, fbm(vWorld.xz / 820.0 + vec2(uTime * 0.016, uTime * 0.006)));
          col *= 1.0 - 0.2 * cs;
          gl_FragColor = vec4(col, 1.0);
          #ifdef USE_FOG
            float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
            float low = exp(-max(vWorld.y - 40.0, 0.0) / 230.0);
            float haze = low * smoothstep(300.0, 2200.0, vFogDepth) * 0.42;
            fogFactor = max(fogFactor, haze);
            vec3 airC = mix(vec3(0.3, 0.38, 0.6), fogColor, smoothstep(2500.0, 9000.0, vFogDepth));
            gl_FragColor.rgb = mix(gl_FragColor.rgb, airC, fogFactor);
          #endif
        }`,
    });
    const mesh = new THREE.Mesh(geo, this.treeMat);
    mesh.frustumCulled = false;
    this.trees = mesh;
    this.scene.add(mesh);
  }

  /* ---------------------------------------------------------------- floating motes in the light */
  buildMotes() {
    const N = 420;
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = Math.random() * 360; pos[i * 3 + 1] = Math.random() * 200; pos[i * 3 + 2] = Math.random() * 360;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
    this.motesMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.uTime, uCam: { value: new THREE.Vector3() }, uPx: { value: this.dpr }, uCol: { value: new THREE.Color(1, 0.94, 0.8) }, uFall: { value: 0 }, uSize: { value: 1 }, uAlpha: { value: 0.8 } },
      vertexShader: `
        attribute float seed; uniform float uTime, uPx, uFall, uSize; uniform vec3 uCam; varying float vA;
        void main() {
          vec3 box = vec3(360.0, 200.0, 360.0);
          vec3 p = position + vec3(uTime * (4.0 + seed * 6.0), sin(uTime * 0.4 + seed * 20.0) * 8.0 - uTime * uFall * (0.6 + seed * 0.8), uTime * 2.0);
          p.x += sin(uTime * 1.3 + seed * 40.0) * uFall * 0.6;   // flakes and leaves sway as they fall
          p = mod(p - uCam + box * 0.5, box) - box * 0.5 + uCam;     // always around the camera
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          vA = (0.35 + 0.65 * seed) * smoothstep(8.0, 30.0, dist) * (1.0 - smoothstep(110.0, 175.0, dist))
               * (0.6 + 0.4 * sin(uTime * 2.0 + seed * 30.0));
          gl_PointSize = uPx * (2.0 + seed * 3.0) * 60.0 * uSize / max(dist, 1.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uCol; uniform float uAlpha; varying float vA;
        void main() { vec2 c = gl_PointCoord - 0.5; float d = dot(c, c); if (d > 0.25) discard;
          gl_FragColor = vec4(uCol, vA * (1.0 - d * 4.0) * uAlpha); }`,
    });
    const pts = new THREE.Points(g, this.motesMat);
    pts.frustumCulled = false;
    // drawn after the painting pass, so the motes stay soft points of light
    this.lateScene = new THREE.Scene();
    this.lateScene.add(pts);
  }

  /* ---------------------------------------------------------------- the painting pass */
  // Every frame is repainted on the GPU: a Kuwahara filter turns the render into broad strokes of
  // flat colour (like oil or gouache), edges get a soft darker line, colours are warmed and lifted.
  // ?paint=0 turns it off for comparison.
  buildPaint() {
    this.paintOn = !this.software && !/[?&]paint=0/.test(location.search);
    if (!this.paintOn) return;
    const small = Math.min(innerWidth, innerHeight) < 700 || /Mobi|Android/i.test(navigator.userAgent);
    // The painting pipeline, all in CSS pixels:
    //  scene → structure tensor → smoothed (two blur passes) → anisotropic Kuwahara (strokes follow the
    //  shapes: along ridges, down slopes) → finish (ink contours from depth, gouache colour) → canvas
    this.paintScale = 1;
    this.paintR = 3;                               // samples per side of the brush grid
    // oil: a bigger brush, visible strokes along the shapes and a relief of thick paint, plus the colour
    // grade below (?look=classic shows the earlier, softer painting, for comparing)
    this.oil = !/[?&]look=classic/.test(location.search);
    this.baseBrush = small ? 4.5 : 6.0;            // brush radius in CSS pixels (smaller = crisper, less smeared)
    this.brush = this.baseBrush;
    const rt = (depth) => new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType, depthBuffer: depth,
      depthTexture: depth ? new THREE.DepthTexture(4, 4) : undefined,
    });
    this.paintRT = rt(true);                        // the scene, with depth
    this.rtA = rt(false); this.rtB = rt(false); this.rtC = rt(false);
    this.paintOut = this.rtB;                       // finish writes here (the tensor is done with it by then)
    const VS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    const pass = (fs, uniforms, defines = {}) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms, defines, vertexShader: VS, fragmentShader: fs });
    const texel = () => ({ value: new THREE.Vector2(1, 1) });

    this.tensorMat = pass(`
      uniform sampler2D tSrc; uniform vec2 uTexel; varying vec2 vUv;
      vec3 c(float x, float y) { return texture2D(tSrc, vUv + vec2(x, y) * uTexel).rgb; }
      void main() {
        vec3 u = (-c(-1.,-1.) - 2.*c(-1.,0.) - c(-1.,1.) + c(1.,-1.) + 2.*c(1.,0.) + c(1.,1.)) * 0.25;
        vec3 v = (-c(-1.,-1.) - 2.*c(0.,-1.) - c(1.,-1.) + c(-1.,1.) + 2.*c(0.,1.) + c(1.,1.)) * 0.25;
        gl_FragColor = vec4(dot(u, u), dot(v, v), dot(u, v), 1.0);
      }`, { tSrc: { value: this.paintRT.texture }, uTexel: texel() });

    const blurFS = `
      uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        vec4 s = texture2D(tSrc, vUv) * 0.2270;
        s += (texture2D(tSrc, vUv + uDir * 1.3846) + texture2D(tSrc, vUv - uDir * 1.3846)) * 0.3162;
        s += (texture2D(tSrc, vUv + uDir * 3.2308) + texture2D(tSrc, vUv - uDir * 3.2308)) * 0.0703;
        gl_FragColor = s;
      }`;
    this.blurH = pass(blurFS, { tSrc: { value: this.rtA.texture }, uDir: texel() });
    this.blurV = pass(blurFS, { tSrc: { value: this.rtB.texture }, uDir: texel() });

    this.akfMat = this.makePaintMat(this.paintR);

    this.finishMat = pass(`
      #include <packing>
      uniform sampler2D tSrc; uniform sampler2D tDepth; uniform vec2 uTexel; uniform float uNear, uFar; uniform vec3 uTodMul, uTodAdd;
      uniform sampler2D tTensor; uniform float uStroke, uBrushPx, uPxAngle; uniform mat4 uInvProj, uCamWorld;
      varying vec2 vUv;
      ${NOISE}
      // where on the ground (in the world) this pixel lies, from the depth buffer
      vec4 viewPos(vec2 uv) { vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0); return v / v.w; }
      // stroke noise fixed to the world, so the strokes travel with the mountains instead of the screen;
      // slopes are folded into the plane by their height so steep faces get strokes too
      float wn(vec3 p, float s) { return vnoise(vec2(p.x + p.y * 0.6, p.z - p.y * 0.6) / s); }
      float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
      float ld(vec2 uv) { return log(-perspectiveDepthToViewZ(texture2D(tDepth, uv).x, uNear, uFar)); }
      void main() {
        vec3 col = texture2D(tSrc, vUv).rgb;
        if (uStroke > 0.0) {
          // brush strokes: streaky noise stretched along the local stroke direction (from the smoothed
          // structure tensor), lit from the upper left so the paint seems to stand off the canvas
          vec3 g = texture2D(tTensor, vUv).xyz;
          float E = g.x, G = g.y, F = g.z;
          float root = sqrt((G - E) * (G - E) + 4.0 * F * F);
          vec2 t = vec2(0.5 * (G + E + root) - E, -F);
          t = length(t) > 1e-8 ? normalize(t) : vec2(0.0, 1.0);
          vec2 n = vec2(-t.y, t.x);
          // line integral convolution: noise smeared along the stroke direction (on screen), but read
          // at each sample's spot in the world. Strokes keep about one brush across on screen: two
          // world scales an octave apart, faded by distance, so nothing pops while the camera flies
          vec4 v0 = viewPos(vUv);
          float wpp = -v0.z * uPxAngle;                         // world size of one painted pixel here
          float lv = log2(max(wpp * uBrushPx * 0.9, 1e-3));
          float l0 = floor(lv), fr = lv - l0;
          float sc0 = exp2(l0), sc1 = sc0 * 2.0;
          float a0 = 0.0, a1 = 0.0;
          for (int i = -3; i <= 3; i++) {
            vec2 uv = vUv + t * float(i) * uBrushPx * 0.6 * uTexel;
            vec3 w = (uCamWorld * viewPos(uv)).xyz;
            a0 += wn(w, sc0); a1 += wn(w, sc1);
          }
          float s0 = smoothstep(0.36, 0.64, mix(a0, a1, fr) / 7.0);
          float relief = dot(vec2(dFdx(s0), dFdy(s0)), vec2(-0.6, 0.8)) * uBrushPx * 0.6;
          float d = ld(vUv);
          float k = uStroke * (1.0 - smoothstep(8.6, 9.8, d) * 0.6);    // far away the strokes thin out
          col *= 1.0 + (s0 - 0.5) * 0.14 * k + clamp(relief, -1.0, 1.0) * 0.16 * k;
        }
        // soft darker edge where colour changes sharply (like wet paint pooling at the edge of a stroke)
        float e = abs(luma(texture2D(tSrc, vUv + vec2(1.5, 0.) * uTexel).rgb) - luma(texture2D(tSrc, vUv - vec2(1.5, 0.) * uTexel).rgb))
                + abs(luma(texture2D(tSrc, vUv + vec2(0., 1.5) * uTexel).rgb) - luma(texture2D(tSrc, vUv - vec2(0., 1.5) * uTexel).rgb));
        col *= 1.0 - smoothstep(0.05, 0.3, e) * 0.12 * (1.0 - smoothstep(0.35, 0.8, luma(col)));
        // gouache sits in flat-ish values: nudge brightness toward a few steps, keeping the hue
        float lv = luma(col);
        float steps = 7.0;
        float lq = (floor(lv * steps) + smoothstep(0.3, 0.7, fract(lv * steps))) / steps;
        col *= mix(1.0, lq / max(lv, 1e-3), 0.35);
        // ink contour where depth jumps: ridges against what lies behind them, the line wobbling like a hand
        vec2 wob = (vec2(vnoise(vUv * vec2(90., 60.)), vnoise(vUv * vec2(60., 90.) + 7.)) - 0.5) * 1.6 * uTexel;
        vec2 uv = vUv + wob;
        float d0 = ld(uv);
        // second difference: zero on any smooth slope, however steep it runs away from the eye (the
        // first difference made stripes there from depth steps); large only where the depth breaks
        float dz = abs(ld(uv + vec2(1.5, 0.) * uTexel) + ld(uv - vec2(1.5, 0.) * uTexel) - 2.0 * d0)
                 + abs(ld(uv + vec2(0., 1.5) * uTexel) + ld(uv - vec2(0., 1.5) * uTexel) - 2.0 * d0);
        float near = 1.0 - smoothstep(7.0, 9.6, d0);          // lines fade out far away, like detail in a painting
        float ink = smoothstep(0.12, 0.36, dz) * (0.3 + 0.7 * near);
        col = mix(col, col * vec3(0.36, 0.34, 0.48), ink * 0.6);
        // gouache colour: richer, shadows cool and violet, lights warm
        float l = luma(col);
        col = mix(vec3(l), col, 1.16);
        float sh = 1.0 - smoothstep(0.03, 0.28, l);
        col = mix(col, col * vec3(0.9, 0.92, 1.2) + vec3(0.012, 0.014, 0.03), sh * 0.75);   // shadows: lifted, cool, coloured
        col += vec3(0.03, 0.018, -0.012) * smoothstep(0.35, 0.85, l);
        if (uStroke > 0.0) {
          // colour grade, like gouache on toned paper: the darks lifted and violet instead of near black,
          // the lights warm, and the loud lime greens pulled toward olive and sage
          float L = luma(col);
          col = mix(col, col * 0.88 + vec3(0.04, 0.032, 0.07), 1.0 - smoothstep(0.02, 0.3, L));
          float gdom = clamp((col.g - max(col.r, col.b)) * 3.2, 0.0, 1.0);
          col = mix(vec3(luma(col)), col, 1.0 - gdom * 0.12);
          col.r += gdom * 0.025;
          col += vec3(0.045, 0.026, -0.018) * smoothstep(0.5, 0.92, L);
          col = mix(col, col * col * (3.0 - 2.0 * col), 0.18);     // a touch more midtone contrast
        }
        col = col * uTodMul + uTodAdd;                       // the light of the visitor's time of day
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`, { tSrc: { value: this.rtC.texture }, tDepth: { value: this.paintRT.depthTexture }, uTexel: texel(), uNear: { value: 5 }, uFar: { value: 40000 },
        uTodMul: { value: new THREE.Vector3(1, 1, 1) }, uTodAdd: { value: new THREE.Vector3(0, 0, 0) },
        tTensor: { value: this.rtA.texture }, uStroke: { value: this.oil ? 1 : 0 }, uBrushPx: { value: this.brush },
        uPxAngle: { value: 0.001 }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() } });

    // soft focus behind a section of text (the projects, the contact): a wide disc blur, run only when
    // asked for and at the painting's own resolution (on a sharp screen that is a quarter of the pixels)
    this.softMat = pass(`uniform sampler2D tSrc; uniform float uBlur; uniform vec2 uTexel; varying vec2 vUv;
      void main() {
        vec3 col = texture2D(tSrc, vUv).rgb, acc = col; float n = 1.0;
        for (int i = 0; i < 24; i++) {
          float a = float(i) * 2.39996, r = sqrt(float(i) + 0.5) / sqrt(24.0);
          acc += texture2D(tSrc, vUv + vec2(cos(a), sin(a)) * r * 22.0 * uBlur * uTexel).rgb; n += 1.0;
        }
        gl_FragColor = vec4(mix(col, acc / n, min(1.0, uBlur * 1.5)), 1.0);
      }`, { tSrc: { value: this.paintOut.texture }, uBlur: { value: 0 }, uTexel: texel() });

    this.blitMat = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      uniforms: { tSrc: { value: this.paintOut.texture }, uPx: { value: 1 } },
      vertexShader: VS,
      fragmentShader: `uniform sampler2D tSrc; uniform float uPx; varying vec2 vUv;
        float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          vec3 col = texture2D(tSrc, vUv).rgb;
          // canvas: a faint weave and grain in the paint, fixed to the screen like a real canvas
          vec2 p = gl_FragCoord.xy / uPx;
          float weave = sin(p.x * 1.9) * sin(p.y * 1.9);
          float grain = h(floor(p)) - 0.5;
          col *= 1.0 + weave * 0.018 + grain * 0.035;
          // a soft vignette, as if the painting were lit from the middle
          vec2 vq = vUv - 0.5;
          col *= 1.0 - 0.2 * pow(clamp(length(vq * vec2(1.0, 0.8)) * 1.45, 0.0, 1.0), 2.4);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blitMat);
    quad.frustumCulled = false;
    this.paintQuad = quad;
    this.paintScene = new THREE.Scene();
    this.paintScene.add(quad);
    this.paintCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  makePaintMat(R) {
    // Anisotropic Kuwahara (Kyprianidis, Kang & Döllner): the brush is an ellipse stretched along the
    // local edge direction, so strokes run along ridges and slopes. Eight soft sectors; each sector's
    // mean is blended by how calm it is. R (grid samples per side) is a compile-time constant.
    return new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      defines: { R: R },
      uniforms: { tSrc: { value: this.paintRT.texture }, tTensor: { value: this.rtA.texture }, uTexel: { value: new THREE.Vector2(1, 1) }, uBrush: { value: this.brush } },
      vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: `
        precision highp float;
        uniform sampler2D tSrc; uniform sampler2D tTensor; uniform vec2 uTexel; uniform float uBrush;
        varying vec2 vUv;
        void main() {
          vec3 g = texture2D(tTensor, vUv).xyz;           // E, G, F
          float E = g.x, G = g.y, F = g.z;
          float root = sqrt((G - E) * (G - E) + 4.0 * F * F);
          float l1 = 0.5 * (G + E + root), l2 = 0.5 * (G + E - root);
          vec2 t = vec2(l1 - E, -F);
          t = length(t) > 1e-8 ? normalize(t) : vec2(0.0, 1.0);
          vec2 n = vec2(-t.y, t.x);
          float A = (l1 + l2) > 1e-8 ? (l1 - l2) / (l1 + l2) : 0.0;
          float a = uBrush * clamp(1.0 + A, 0.1, 2.0);    // long along the stroke
          float b = uBrush * clamp(1.0 / (1.0 + A), 0.1, 2.0);
          vec3 m[8]; vec3 s[8]; float w8[8];
          for (int k = 0; k < 8; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); w8[k] = 0.0; }
          const float zeta = 0.4, eta = 0.33;
          for (int j = -R; j <= R; j++) {
            for (int i = -R; i <= R; i++) {
              vec2 v = vec2(float(i), float(j)) / float(R);
              if (dot(v, v) > 1.0) continue;
              vec2 o = t * (a * v.x) + n * (b * v.y);
              vec3 c = texture2D(tSrc, vUv + o * uTexel).rgb;
              float w[8]; float sum = 0.0; float z, vxx, vyy;
              vxx = zeta - eta * v.x * v.x; vyy = zeta - eta * v.y * v.y;
              z = max(0.0, v.y + vxx);  w[0] = z * z; sum += w[0];
              z = max(0.0, -v.x + vyy); w[2] = z * z; sum += w[2];
              z = max(0.0, -v.y + vxx); w[4] = z * z; sum += w[4];
              z = max(0.0, v.x + vyy);  w[6] = z * z; sum += w[6];
              vec2 u = 0.70710678 * vec2(v.x - v.y, v.x + v.y);
              vxx = zeta - eta * u.x * u.x; vyy = zeta - eta * u.y * u.y;
              z = max(0.0, u.y + vxx);  w[1] = z * z; sum += w[1];
              z = max(0.0, -u.x + vyy); w[3] = z * z; sum += w[3];
              z = max(0.0, -u.y + vxx); w[5] = z * z; sum += w[5];
              z = max(0.0, u.x + vyy);  w[7] = z * z; sum += w[7];
              float gw = exp(-3.125 * dot(v, v)) / max(sum, 1e-4);
              vec3 c2 = c * c;
              for (int k = 0; k < 8; k++) { float wk = w[k] * gw; m[k] += c * wk; s[k] += c2 * wk; w8[k] += wk; }
            }
          }
          vec3 acc = vec3(0.0); float aw = 0.0;
          float sg[8]; vec3 mn[8]; float smin = 1e9;
          for (int k = 0; k < 8; k++) {
            vec3 mean = m[k] / max(w8[k], 1e-4);
            vec3 var = abs(s[k] / max(w8[k], 1e-4) - mean * mean);
            float sigma = sqrt(var.r + var.g + var.b);
            // weight by calmness, relative to the calmest sector: at a strong edge every sector is busy,
            // and absolute weights would all collapse to ~0 (which used to darken high-contrast edges)
            sg[k] = sigma; mn[k] = mean; smin = min(smin, sigma);
          }
          for (int k = 0; k < 8; k++) {
            float alpha = 1.0 / (1.0 + pow(255.0 * max(sg[k] - smin * 0.5, 0.0), 8.0) * 1e-8);
            acc += mn[k] * alpha; aw += alpha;
          }
          gl_FragColor = vec4(acc / max(aw, 1e-6), 1.0);
        }`,
    });
  }

  set blur(v) { if (this.softMat) this.softMat.uniforms.uBlur.value = v; }

  // 0 summer, 1 autumn, 2 winter, 3 spring; eases over a couple of seconds unless instant
  setSeason(i, instant = false) {
    this.seasonTarget.set(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0, i === 3 ? 1 : 0);
    if (instant) this.uSeason.value.copy(this.seasonTarget);
  }

  // the visitor's local hour (0–24, fractional) tints the whole painting: dawn, day, golden hour, dusk, night
  setTimeOfDay(h) {
    const keys = [   // hour, multiply rgb, add rgb
      [0, [0.62, 0.68, 0.92], [0.0, 0.005, 0.03]],
      [5, [0.66, 0.7, 0.92], [0.01, 0.005, 0.03]],
      [6.5, [0.98, 0.9, 0.95], [0.04, 0.015, 0.03]],
      [9, [1, 1, 1], [0, 0, 0]],
      [16.5, [1, 1, 1], [0, 0, 0]],
      [18.5, [1.08, 0.95, 0.82], [0.03, 0.008, 0.0]],
      [20.3, [0.88, 0.78, 0.92], [0.03, 0.0, 0.04]],
      [22, [0.62, 0.68, 0.92], [0.0, 0.005, 0.03]],
      [24, [0.62, 0.68, 0.92], [0.0, 0.005, 0.03]],
    ];
    let i = 0;
    while (i < keys.length - 2 && keys[i + 1][0] <= h) i++;
    const [h0, m0, a0] = keys[i], [h1, m1, a1] = keys[i + 1];
    const t = clamp((h - h0) / Math.max(1e-3, h1 - h0), 0, 1), e = t * t * (3 - 2 * t);
    const mix = (a, b) => a.map((v, k) => v + (b[k] - v) * e);
    this.tod = { mul: mix(m0, m1), add: mix(a0, a1) };
    if (this.finishMat) { this.finishMat.uniforms.uTodMul.value.set(...this.tod.mul); this.finishMat.uniforms.uTodAdd.value.set(...this.tod.add); }
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    if (this.paintRT) {
      const pw = Math.round(w * this.paintScale), ph = Math.round(h * this.paintScale);
      for (const t of [this.paintRT, this.rtA, this.rtB, this.rtC]) t.setSize(pw, ph);
      const tx = 1 / pw, ty = 1 / ph;
      this.tensorMat.uniforms.uTexel.value.set(tx, ty);
      this.akfMat.uniforms.uTexel.value.set(tx, ty);
      this.finishMat.uniforms.uTexel.value.set(tx, ty);
      this.blurH.uniforms.uDir.value.set(tx, 0);
      this.blurV.uniforms.uDir.value.set(0, ty);
      this.blitMat.uniforms.uPx.value = this.dpr;
      this.softMat.uniforms.uTexel.value.set(tx, ty);
      this.finishMat.uniforms.uNear.value = this.camera.near;
      this.finishMat.uniforms.uFar.value = this.camera.far;
    }
    this.camera.aspect = w / h;
    // narrow phones get a wider lens so the mountains still fit
    this.camera.fov = w / h < 0.8 ? 58 : 42;
    this.camera.updateProjectionMatrix();
  }

  /* ---------------------------------------------------------------- frame */
  render(force = false) {
    if (!this.ready || (this.benching && !force)) return;
    if (this.paused) {
      // covered by the photos: draw nothing, but still hand the browser a (cleared) frame. A WebGL
      // canvas that stops producing frames made Chrome stall the whole page for up to a second.
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      return;
    }
    // Standing still (no scrolling, the opening over, nothing easing): only wind, clouds and birds move,
    // slowly, so every other frame is enough. Halves the graphics work while someone reads, which keeps
    // weaker laptops cool, so they do not slow down later when the scrolling starts again.
    const still = !force && this.intro < 0.001 && Math.abs(this.target - this.t) < 2e-5 &&
      Math.abs(this.uSeason.value.dot(this.seasonTarget) - 1) < 1e-3 &&
      !(this.overlay && this.overlay.scene.children.some((o) => o.visible));
    const skippedLast = this.skipped;
    this.skipped = still && !skippedLast;
    if (this.skipped) return;
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    this.uTime.value = this.clock.elapsedTime;
    // critically damped follow: smooth start and stop, no jitter from wheel steps
    const k = 1 - Math.exp(-dt * (this.reduced ? 30 : 4.2));
    this.t += (this.target - this.t) * k;

    const t = clamp(this.t, 0, 1);
    const p = this.posCurve.getPointAt(t);
    const l = this.lookCurve.getPointAt(Math.min(1, t));
    // a breath of motion even when you stop scrolling
    const time = this.clock.elapsedTime;
    if (!this.reduced) { p.y += Math.sin(time * 0.6) * 6; p.x += Math.sin(time * 0.37) * 8; }

    const e = this.intro;            // already eased by the opening
    const cam = this.camera;
    cam.position.copy(p).lerp(this.introPos, e);
    const look = l.clone().lerp(this.introLook, e);
    const sm = this.summit;
    this.uFar.value = 1 + Math.max(e, sm) * 1.8;
    if (sm > 0) { cam.position.lerp(this.summitPos, sm); look.lerp(this.summitLook, sm); }
    cam.lookAt(look);
    // bank gently into the valley's bends
    const ahead = this.posCurve.getPointAt(Math.min(1, t + 0.01));
    const side = new THREE.Vector3().subVectors(ahead, p).normalize();
    cam.rotateZ(clamp(-side.x * 0.12, -0.08, 0.08) * (1 - e) * (1 - sm));

    for (const c of this.clouds.children) {
      c.position.x += c.userData.drift * dt;
      if (c.userData.sea) c.material.opacity = c.userData.op * (1 - sm * 0.9);   // the sea of cloud parts at the top
    }
    // seasons ease from one to the next; the drifting specks become leaves, snow or petals
    const S = this.uSeason.value;
    S.lerp(this.seasonTarget, 1 - Math.exp(-dt * 1.6));
    if (this.motesMat) {
      const u = this.motesMat.uniforms;
      u.uCol.value.setRGB(1, 0.94, 0.8).multiplyScalar(S.x)
        .add(new THREE.Color(0.95, 0.55, 0.18).multiplyScalar(S.y))
        .add(new THREE.Color(1, 1, 1).multiplyScalar(S.z))
        .add(new THREE.Color(1, 0.8, 0.88).multiplyScalar(S.w));
      u.uFall.value = 6 * S.y + 12 * S.z + 3 * S.w;
      u.uSize.value = S.x + 1.7 * S.y + 1.5 * S.z + 1.3 * S.w;
      u.uAlpha.value = 0.8 * S.x + 0.95 * (S.y + S.z + S.w);
      const add = S.x > 0.5;
      if ((this.motesMat.blending === THREE.AdditiveBlending) !== add) { this.motesMat.blending = add ? THREE.AdditiveBlending : THREE.NormalBlending; this.motesMat.needsUpdate = true; }
    }
    if (this.scene.fog) this.scene.fog.color.copy(this.fogBase).lerp(this.fogWinter, S.z);
    for (const b of this.birds) {
      const u = b.userData, a = u.ph + time * u.w;
      b.position.set(u.c.x + Math.cos(a) * u.r, u.c.y + Math.sin(time * 0.7 + u.ph) * 6, u.c.z + Math.sin(a) * u.r);
      const flap = 0.55 + 0.45 * Math.abs(Math.sin(time * 5 + u.ph * 3)) * (Math.sin(time * 0.9 + u.ph) > -0.2 ? 1 : 0.3);
      b.scale.set(u.size, u.size * 0.5 * flap, 1);
      b.material.opacity = smooth(120, 260, b.position.distanceTo(cam.position));
    }
    this.sky.position.copy(cam.position);
    if (this.treeMat) {
      // the painted trees are lit from their right; mirror them when the sun is on the left of the view
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      this.treeMat.uniforms.uSunSide.value = right.dot(SUN) >= 0 ? 1 : -1;
    }
    if (this.motesMat) this.motesMat.uniforms.uCam.value.copy(cam.position);
    if (this.paintOn) {
      // keep watching: if frames still run long (a busy machine, a bigger window), step down a level
      // (only once the opening is over: its own one-off stalls say nothing about the steady frame rate)
      if (rawDt < 0.25 && this.intro < 0.001 && !document.hidden && !this.qLocked && !skippedLast) {
        this.frameEma = this.frameEma === undefined ? rawDt : this.frameEma * 0.93 + rawDt * 0.07;
        this.frames = (this.frames || 0) + 1;
        if (this.frames > 45) {
          const stepped = this.stepFrom;
          if (stepped && this.frameEma > stepped.ema * 0.85) {
            // stepping down did not make frames faster: the browser itself caps the frame rate (a
            // battery saver, a 30 Hz screen, a background tab). Go back up and stop watching.
            this.setQuality(stepped.level);
            this.qLocked = true;
          } else if (this.frameEma > 0.024 && this.qLevel < QUALITY.length - 1) {
            this.stepFrom = { level: this.qLevel, ema: this.frameEma };
            this.setQuality(this.qLevel + 1);
          } else this.stepFrom = null;
        }
      }
      const r = this.renderer, q = this.paintQuad;
      const run = (mat, target) => { q.material = mat; r.setRenderTarget(target); r.render(this.paintScene, this.paintCam); };
      r.setRenderTarget(this.paintRT);
      r.render(this.scene, cam);
      run(this.tensorMat, this.rtA);
      run(this.blurH, this.rtB);
      run(this.blurV, this.rtA);
      run(this.akfMat, this.rtC);
      const fu = this.finishMat.uniforms;
      fu.uInvProj.value.copy(cam.projectionMatrixInverse);
      fu.uCamWorld.value.copy(cam.matrixWorld);
      fu.uPxAngle.value = 2 * Math.tan(cam.fov * Math.PI / 360) / Math.max(1, this.paintRT.height);
      run(this.finishMat, this.rtB);
      const soft = this.softMat.uniforms.uBlur.value > 0.001;
      if (soft) run(this.softMat, this.rtA);
      this.blitMat.uniforms.tSrc.value = (soft ? this.rtA : this.rtB).texture;
      run(this.blitMat, null);
    } else {
      this.renderer.render(this.scene, cam);
    }
    if (this.lateScene) {
      const r = this.renderer;
      r.autoClear = false;
      r.render(this.lateScene, cam);
      r.autoClear = true;
    }
    if (this.overlay && this.overlay.scene.children.some((o) => o.visible)) {
      // screen-space layer on top (the name's grains), drawn without clearing the valley
      const r = this.renderer;
      r.autoClear = false;
      r.clearDepth();
      r.render(this.overlay.scene, this.overlay.camera);
      r.autoClear = true;
    }
  }
}
