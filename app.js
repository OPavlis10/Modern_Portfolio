/* Ondřej Pavlis — trail portfolio
   opening → the trail profile draws itself while the valley loads; the curtain lifts above a sea
             of cloud, the camera dives to the trailhead and the name settles out of scrambled glyphs
   journey → scroll moves the camera up the valley (eased every frame, so it never steps)
   name    → dissolves into grains as the run starts
   about   → lines reveal, snapshots drift past at their own speed */
import * as THREE from "three";
import { Valley } from "./trail.js?v=90";
import { Shelf, BOOKS } from "./books.js?v=15";

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const html = document.documentElement;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const BASE_ALT = 1050;      // the trailhead sits at 1050 m

/* ---------------------------------------------------------------- opening: profile + counter */
const opening = document.getElementById("opening");
const opPath = document.getElementById("opPath");
const opCount = document.getElementById("opCount");
let profile = null;          // [[distance 0..1, altitude m]]

function profilePath(w, h, pad) {
  const lo = profile[0][1], hi = Math.max(...profile.map((p) => p[1]));
  return profile.map(([d, a], i) => `${i ? "L" : "M"}${(d * w).toFixed(1)} ${(h - pad - ((a - lo) / (hi - lo)) * (h - pad * 2)).toFixed(1)}`).join("");
}

// The profile draws at an even pace, never faster than FILL seconds end to end, so a quick load
// still reads as one calm stroke; a slow one creeps on a little past the real progress instead of
// freezing. counterFull resolves once the line has reached the summit.
// The stroke waits HOLD ms first: that is when the browser parses three.js and the terrain, and any
// hitch then falls on a still picture rather than a moving line.
const FILL = 1.8, HOLD = 650;
let shown = 0, goal = 0, loaded = 0, lastPaint = 0, firstPaint = 0, fullDone;
const counterFull = new Promise((r) => { fullDone = r; });
function paintCounter(now) {
  if (!firstPaint) firstPaint = now;
  // real time between frames (capped at a quarter second), so a slow machine does not stretch the opening
  const dt = lastPaint && now - firstPaint > HOLD ? Math.min((now - lastPaint) / 1000, 0.25) : 0;
  lastPaint = now;
  const cap = loaded >= 1 ? 1 : Math.min(0.97, loaded + 0.07);     // a little ahead of the bytes, never done early
  const speed = goal < loaded ? 1 : 0.12;                         // past the real progress: slow creep
  goal = Math.min(cap, goal + (dt / FILL) * speed);
  shown += (goal - shown) * (1 - Math.exp(-dt * 9));
  if (loaded >= 1 && goal >= 1 && shown > 0.996) { shown = 1; fullDone(); }
  opCount.textContent = Math.round(shown * 100);
  if (opPath.getTotalLength) {
    const L = opPath.getTotalLength();
    opPath.style.strokeDasharray = L;
    opPath.style.strokeDashoffset = L * (1 - shown);
  }
}

/* ---------------------------------------------------------------- the valley */
const valley = new Valley(document.getElementById("scene"), { onProgress: (p) => { loaded = p; } });

/* ---------------------------------------------------------------- name: scramble in, dissolve out */
const nameCanvas = document.getElementById("nameCanvas");
const nctx = nameCanvas.getContext("2d", { willReadFrequently: true });
const NAME = "Ondřej Pavlis";
const GLYPHS = "abcdefghijklmnopqrstuvwxyz#%&*+=<>/{}ěščřžýáíé";
let grains = false, nameImg = null, nameProgress = 0, nameDrawn = -1, fontSize = 0, charX = [];
let scramble = reduced ? 1 : 0;     // 0 = all glyphs random, 1 = settled
let scrambleStart = Infinity;

function layoutName() {
  const cssW = Math.min(innerWidth * 0.92, 1180);
  if (!(cssW > 40)) return false;
  const nd = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(cssW * nd);
  nctx.font = `500 ${w / 6.2}px Fraunces`;
  fontSize = (w / 6.2) * (w * 0.96) / nctx.measureText(NAME).width;
  const h = Math.round(fontSize * 1.3);
  nameCanvas.width = w; nameCanvas.height = h;
  nameCanvas.style.height = h / nd + "px";
  nctx.font = `500 ${fontSize}px Fraunces`;
  const total = nctx.measureText(NAME).width;
  let x = (w - total) / 2;
  charX = [...NAME].map((ch) => { const cw = nctx.measureText(ch).width; const c = x + cw / 2; x += cw; return c; });
  return true;
}

function drawText(str) {
  const w = nameCanvas.width, h = nameCanvas.height;
  nctx.clearRect(0, 0, w, h);
  nctx.font = `500 ${fontSize}px Fraunces`;
  nctx.textAlign = "center"; nctx.textBaseline = "alphabetic";
  nctx.fillStyle = "#fffaf2";
  [...str].forEach((ch, i) => nctx.fillText(ch, charX[i], fontSize * 1.05));
}

// The name dissolves on the GPU: every grain is a point drawn over the whole screen, so the grains
// can fly far beyond the name instead of vanishing at the edge of its box.
let grainPts = null;
const grainScene = new THREE.Scene();
const grainCam = new THREE.OrthographicCamera(0, 1, 0, -1, -1, 1);
const grainMat = new THREE.ShaderMaterial({
  transparent: true, depthTest: false, depthWrite: false,
  uniforms: { uP: { value: 0 }, uReach: { value: 800 }, uW: { value: 1000 }, uPx: { value: 2.2 }, uTime: { value: 0 }, uOff: { value: new THREE.Vector2() } },
  vertexShader: `
    attribute vec3 seed; attribute float a0;
    uniform float uP, uReach, uW, uPx, uTime; uniform vec2 uOff;
    varying float vA;
    void main() {
      float start = 0.18 * ((position.x + uOff.x) / uW) + seed.x * 0.14;
      float q = clamp((uP - start) / (1.0 - start), 0.0, 1.0);
      float e = q * (0.45 + 0.55 * q);
      vec2 p = position.xy + uOff;
      // drift up and to the right like ash in a warm updraft, with a little flutter
      p.x += e * (seed.y * 1.5 - 0.25) * uReach + sin(seed.z * 12.0 + q * 6.0 + uTime * 0.8) * q * 22.0;
      p.y -= e * (0.45 + seed.z * 1.1) * uReach;
      vA = a0 * (1.0 - smoothstep(0.15 + seed.y * 0.35, 0.85, q));
      gl_PointSize = uPx * (1.0 + q * 1.6 * seed.z);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, -p.y, 0.0, 1.0);
    }`,
  fragmentShader: `
    varying float vA;
    void main() {
      vec2 c = gl_PointCoord - 0.5;
      if (dot(c, c) > 0.25) discard;
      gl_FragColor = vec4(1.0, 0.98, 0.95, vA);
    }`,
});

function buildGrains() {
  drawText(NAME);
  const w = nameCanvas.width, h = nameCanvas.height;
  nameImg = nctx.getImageData(0, 0, w, h);
  const nd = Math.min(devicePixelRatio || 1, 2);
  const src = nameImg.data;
  // typed arrays sized for the worst case, trimmed after: far less work than growing plain arrays
  const max = Math.ceil(w / 2) * Math.ceil(h / 2);
  const posA = new Float32Array(max * 3), seedA = new Float32Array(max * 3), a0A = new Float32Array(max);
  let n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const a = src[(y * w + x) * 4 + 3];
    if (a > 90) {
      posA[n * 3] = x / nd; posA[n * 3 + 1] = y / nd;   // relative to the name; placed where the name stands each frame
      seedA[n * 3] = Math.random(); seedA[n * 3 + 1] = Math.random(); seedA[n * 3 + 2] = Math.random();
      a0A[n] = a / 255;
      n++;
    }
  }
  const pos = posA.subarray(0, n * 3), seed = seedA.subarray(0, n * 3), a0 = a0A.subarray(0, n);
  if (grainPts) { grainScene.remove(grainPts); grainPts.geometry.dispose(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("seed", new THREE.BufferAttribute(seed, 3));
  g.setAttribute("a0", new THREE.BufferAttribute(a0, 1));
  grainPts = new THREE.Points(g, grainMat);
  grainPts.frustumCulled = false;
  grainPts.visible = false;
  grainScene.add(grainPts);
  grainCam.right = innerWidth; grainCam.bottom = -innerHeight; grainCam.updateProjectionMatrix();
  grainMat.uniforms.uW.value = innerWidth;
  grainMat.uniforms.uReach.value = Math.max(innerHeight, innerWidth * 0.6) * 1.05;
  valley.overlay = { scene: grainScene, camera: grainCam };
  grains = true;
  nameDrawn = -1;
}

function drawName(now) {
  if (!fontSize) return;
  if (scramble < 1) {
    // the run started before the name settled: settle it now so it can dissolve straight away
    if (nameProgress > 0.008 && now >= scrambleStart) { drawText(NAME); scramble = 1; buildGrains(); return; }
    if (now < scrambleStart) return;
    const t = clamp((now - scrambleStart) / 1500, 0, 1);
    let s = "";
    [...NAME].forEach((ch, i) => {
      const settleAt = 0.15 + (i / NAME.length) * 0.7;
      s += ch === " " || t >= settleAt ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0];
    });
    drawText(s);
    if (t >= 1) {
      // the grains are only needed once the page scrolls: build them in a quiet moment, not on the
      // frame the name lands (scrolling earlier builds them at once, in the branch above)
      scramble = 1;
      const later = window.requestIdleCallback || ((f) => setTimeout(f, 200));
      later(() => { if (!grains) buildGrains(); }, { timeout: 1500 });
    }
    return;
  }
  if (!grains) {
    if (nameProgress > 0.008) buildGrains();   // scrolled before the quiet-moment build: do it now
    else return;
  }
  grainMat.uniforms.uTime.value = now / 1000;
  if (Math.abs(nameProgress - nameDrawn) < 0.0005) return;
  nameDrawn = nameProgress;
  const p = nameProgress;
  if (reduced) { nameCanvas.style.opacity = 1 - p; return; }
  // crisp text while still; grains the moment the run starts
  const moving = p > 0.008;
  if (moving) { const r = nameCanvas.getBoundingClientRect(); grainMat.uniforms.uOff.value.set(r.left, r.top); }
  nameCanvas.style.opacity = moving ? 0 : 1;
  grainPts.visible = moving && p < 0.999;
  grainMat.uniforms.uP.value = p;
}

/* ---------------------------------------------------------------- roles */
const roleEl = document.getElementById("role");
const ROLES = ["developer", "hybrid athlete", "security nerd", "reader", "student"];
let roleIx = 0;
// time-based, and a new word cancels the previous one, so a throttled tab can't leave glyph soup
let roleRun = 0;
function scrambleTo(word) {
  const from = ROLES[(roleIx + ROLES.length - 1) % ROLES.length], len = Math.max(from.length, word.length);
  const run = ++roleRun, t0 = performance.now(), DUR = 650;
  const tick = (now) => {
    if (run !== roleRun) return;
    const t = clamp((now - t0) / DUR, 0, 1);
    let s = "";
    for (let i = 0; i < len; i++) {
      const settle = 0.25 + (i / len) * 0.75, start = (i / len) * 0.35;
      s += t >= settle ? (word[i] || "") : t > start ? GLYPHS[(Math.random() * 26) | 0] : (from[i] || "");
    }
    roleEl.textContent = t >= 1 ? word : s;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---------------------------------------------------------------- scroll */
const aboutEl = document.getElementById("about");
const kmEl = document.getElementById("km"), upEl = document.getElementById("up");
const dot = document.getElementById("profileDot"), line = document.getElementById("profileLine");
const navLinks = [...document.querySelectorAll(".top nav a")];
const hero = document.querySelector(".hero");
const lines = document.querySelector(".reveal-lines");
lines.querySelectorAll("span").forEach((s) => { s.innerHTML = `<i>${s.innerHTML}</i>`; });
let trailKm = 4.0, profLo = 0, profHi = 1;

function altAt(p) {
  if (!profile) return BASE_ALT;
  // profile is in distance order; find the segment that holds p
  let a = 0;
  while (a < profile.length - 2 && profile[a + 1][0] < p) a++;
  const [d0, h0] = profile[a], [d1, h1] = profile[a + 1];
  return h0 + (h1 - h0) * clamp((p - d0) / Math.max(1e-6, d1 - d0), 0, 1);
}

/* ---------------------------------------------------------------- Stay Up: exploded panel */
const ridgeEl = document.getElementById("ridge");
const suStack = document.getElementById("suStack");
const suStage = suStack.parentElement;
const suSticky = suStage.closest(".su-sticky");
const suLayers = [...suStack.querySelectorAll(".su-layer")];
const suLabels = [...document.querySelectorAll("#suLabels button")];
const suLines = document.getElementById("suLines");
suLayers.forEach((l) => l.style.setProperty("--i", 6 - Number(l.dataset.n)));
let suLast = -1;

function stayUp(y) {
  const span = L.ridge.h - innerHeight;
  const q = clamp((y - L.ridge.top) / Math.max(1, span), 0, 1);
  const before = clamp((y - L.ridge.top + innerHeight) / innerHeight, 0, 1);   // approaching the stop
  if (Math.abs(q - suLast) < 0.0005 && q > 0 && q < 1) return;
  suLast = q;
  const narrow = innerWidth <= 900;
  // apart in the first half, hold, then settle a little as you leave
  const e = reduced ? 1 : smooth(0.04, 0.5, q) * (1 - 0.25 * smooth(0.85, 1, q));
  suStack.style.setProperty("--gap", (e * (narrow ? 44 : 92)).toFixed(1) + "px");
  suStack.style.setProperty("--rz", (-40 + 12 * q + (1 - before) * -8).toFixed(2) + "deg");
  if (narrow) return;

  const st = suStage.getBoundingClientRect();
  // keep the top label clear of the header: measured against the pinned panel, not the viewport,
  // so the labels travel with the panel when it scrolls away (instead of being pushed down)
  const headerGap = 96 - (st.top - suSticky.getBoundingClientRect().top);
  const colX = st.width * 0.66;
  let d = "", dots = "";
  // anchors top to bottom; each label sits level with its layer, nudged down if it would overlap
  const items = suLayers.map((layer) => {
    const a = layer.querySelector(".anchor").getBoundingClientRect();
    return { n: Number(layer.dataset.n), ax: a.left - st.left, ay: a.top - st.top };
  }).sort((p, q2) => p.ay - q2.ay);
  let prev = -Infinity;
  for (const it of items) {
    const label = suLabels[it.n - 1];
    const on = e > 0.3 + (6 - it.n) * 0.07;
    label.classList.toggle("on", on);
    const ly = Math.max(it.ay - 16, prev + 62, headerGap);
    prev = ly;
    label.style.left = Math.min(colX + 14, st.width - 262) + "px";
    label.style.top = ly + "px";
    if (on) {
      d += `M${it.ax.toFixed(1)} ${it.ay.toFixed(1)} L${(it.ax + 40).toFixed(1)} ${it.ay.toFixed(1)} L${(colX - 6).toFixed(1)} ${(ly + 9).toFixed(1)} L${(colX + 6).toFixed(1)} ${(ly + 9).toFixed(1)} `;
      dots += `<circle cx="${it.ax.toFixed(1)}" cy="${it.ay.toFixed(1)}" r="3.2"/>`;
    }
  }
  suLines.innerHTML = `<path d="${d}"/>` + dots;
}

/* ---------------------------------------------------------------- Stay Up: the real app behind each layer */
// A click on a layer (or its label, or the list on phones) opens a screenshot of that part of the
// real panel. The card grows out of whatever was clicked and shrinks back into it.
const SU_SHOTS = {
  1: { src: "shot-menubar.webp", w: 148, h: 64, note: "The live CPU readout in the menu bar" },
  2: { src: "shot-sys.webp", w: 664, h: 640 },
  3: { src: "shot-sleep.webp", w: 664, h: 392 },
  4: { src: "shot-ai.webp", w: 664, h: 288, note: "Switched on: it keeps the Mac awake only while Claude is working" },
  5: { src: "shot-power.webp", w: 664, h: 268 },
  6: { src: "shot-helper.webp", w: 664, h: 420, note: "Both of these switches go through the root helper" },
};
let suOpen = null;
function openShot(n, from) {
  if (suOpen) return;
  const info = SU_SHOTS[n], label = suLabels[n - 1];
  const title = label.querySelector("b").textContent;
  const text = label.textContent.slice(title.length).trim();
  const back = document.createElement("div"); back.className = "shot-back";
  const card = document.createElement("figure"); card.className = "shot";
  card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true"); card.setAttribute("aria-label", title + " in Stay Up");
  card.innerHTML = `<div class="shot-head"><p><b></b></p><button type="button" class="shot-x" aria-label="Close">×</button></div>
    <div class="shot-pic${n === 1 ? " menubar" : ""}"><img alt="" width="${info.w}" height="${info.h}" decoding="async"></div>
    <figcaption class="shot-note"></figcaption>`;
  card.querySelector("b").textContent = title;
  card.querySelector(".shot-head p").append(text);
  const img = card.querySelector("img");
  img.src = "assets/stayup/" + info.src;
  img.alt = "Screenshot of Stay Up: " + title.replace(/^\d+\s*/, "");
  card.querySelector(".shot-note").textContent = (info.note ? info.note + " · " : "") + "from the real app, its UI is in Czech";
  const r = from.getBoundingClientRect();
  card.style.setProperty("--dx", (r.left + r.width / 2 - innerWidth / 2).toFixed(0) + "px");
  card.style.setProperty("--dy", (r.top + r.height / 2 - innerHeight / 2).toFixed(0) + "px");
  document.body.append(back, card);
  if (lenis) lenis.stop();
  const x = card.querySelector(".shot-x");
  suOpen = { back, card, from, focus: document.activeElement };
  card.getBoundingClientRect();   // commit the start position, so the transition runs from the layer
  back.classList.add("on"); card.classList.add("on");
  card.style.removeProperty("--dx"); card.style.removeProperty("--dy");
  x.focus({ preventScroll: true });
  back.addEventListener("click", closeShot);
  x.addEventListener("click", closeShot);
}
function closeShot() {
  if (!suOpen) return;
  const { back, card, from, focus } = suOpen;
  suOpen = null;
  const r = from.getBoundingClientRect();
  card.style.setProperty("--dx", (r.left + r.width / 2 - innerWidth / 2).toFixed(0) + "px");
  card.style.setProperty("--dy", (r.top + r.height / 2 - innerHeight / 2).toFixed(0) + "px");
  card.classList.remove("on"); back.classList.remove("on");
  setTimeout(() => { card.remove(); back.remove(); }, 560);
  if (focus && focus.focus) focus.focus({ preventScroll: true });
  if (lenis) lenis.start();
}
addEventListener("keydown", (e) => {
  if (!suOpen) return;
  if (e.key === "Escape") { e.preventDefault(); closeShot(); }
  else if (e.key === "Tab") { e.preventDefault(); suOpen.card.querySelector(".shot-x").focus(); }   // the only control
});
suLayers.forEach((layer) => layer.addEventListener("click", () => openShot(Number(layer.dataset.n), layer)));
suLabels.forEach((label) => {
  const n = Number(label.dataset.n), layer = suLayers.find((l) => Number(l.dataset.n) === n);
  label.setAttribute("aria-haspopup", "dialog");
  label.addEventListener("click", () => openShot(n, layer));
  label.addEventListener("pointerenter", () => layer.classList.add("hot"));
  label.addEventListener("pointerleave", () => layer.classList.remove("hot"));
});
document.querySelectorAll(".su-list button").forEach((b) => {
  b.setAttribute("aria-haspopup", "dialog");
  b.addEventListener("click", () => openShot(Number(b.dataset.n), suLayers.find((l) => Number(l.dataset.n) === Number(b.dataset.n))));
});

/* ---------------------------------------------------------------- off the screen: photo chapters */
// Each chapter: the photos fly in one after another, settle into a collage and HOLD still for a
// stretch of scrolling (a second or two), then lift away before the next chapter comes in.
const lifeEl = document.getElementById("life");
const lifeGroups = [...lifeEl.querySelectorAll(".life-group")].map((g) => ({
  head: g.querySelector(".life-head"),
  photos: [...g.querySelectorAll(".lp")],
}));
// [left %, top %, width vw, rotation°] — desktop and phone collages
const SLOTS = {
  wide: [
    [[6, 15, 17, -3], [26, 12, 15, 2.5], [45, 50, 28, -1.5], [70, 12, 15, 3], [85, 46, 12.5, -4]],
    [[5, 15, 31, -2], [42, 12, 15, 2], [61, 38, 14, -3], [81, 13, 13, 3]],
  ],
  narrow: [
    [[3, 10, 42, -3], [52, 8, 40, 3], [6, 38, 70, -1.5], [56, 49, 33, 3], [7, 55, 29, -4]],
    [[5, 9, 84, -2], [5, 33, 40, 2], [52, 35, 38, -3], [28, 52, 32, 3]],
  ],
};
function lifeLayout() {
  const set = innerWidth <= 760 ? SLOTS.narrow : SLOTS.wide;
  lifeGroups.forEach((g, gi) => g.photos.forEach((ph, i) => {
    const [x, y, w] = set[gi][i];
    ph.style.left = x + "%"; ph.style.top = y + "%"; ph.style.width = w + "vw";
  }));
}
lifeLayout();
addEventListener("resize", lifeLayout);
function life(y) {
  const span = L.life.h - innerHeight;
  const q = clamp((y - L.life.top) / Math.max(1, span), 0, 1);
  const set = innerWidth <= 760 ? SLOTS.narrow : SLOTS.wide;
  const vh = innerHeight;
  lifeGroups.forEach((g, gi) => {
    const t = clamp(q * lifeGroups.length - gi, 0, 1);          // this chapter's own 0..1
    const live = q * lifeGroups.length - gi > -0.02 && q * lifeGroups.length - gi < 1.02;
    g.head.style.opacity = live ? (smooth(0.18, 0.36, t) * (1 - smooth(0.7, 0.86, t))).toFixed(3) : 0;
    g.photos.forEach((ph, i) => {
      const rot = set[gi][i][3];
      const speed = 1 + ((i * 37) % 5) * 0.12;                   // each photo a little different
      const inT = smooth(0.02 + i * 0.035, 0.26 + i * 0.035, t);  // arrive
      const outT = smooth(0.68 + i * 0.03, 0.97, t);             // leave (after the hold)
      const dy = reduced ? 0 : (1 - inT) * vh * 1.15 * speed - outT * vh * 1.25 * speed;
      const r = reduced ? rot : rot + (1 - inT) * 6 - outT * 5;
      ph.style.opacity = live ? Math.min(inT * 1.6, 1 - outT * 0.4).toFixed(3) : 0;
      ph.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0) rotate(${r.toFixed(2)}deg)`;
    });
  });
}

/* ---------------------------------------------------------------- layout cache */
// Section positions are read once (and again on resize), never inside the scroll handler: reading
// offsetTop after writing styles forces the browser to lay out the whole page again, every frame.
const L = {};
const LAYOUT_IDS = ["about", "life", "ridge", "work", "books", "nature", "food", "summit", "contact"];
function measure() {
  for (const id of LAYOUT_IDS) { const el = document.getElementById(id); L[id] = { top: el.offsetTop, h: el.offsetHeight }; }
  L.navSecs = navLinks.map((a) => {
    const ids = [a.getAttribute("href").slice(1), ...(a.dataset.also || "").split(" ").filter(Boolean)];
    const els = ids.map((id) => document.getElementById(id));
    const top = Math.min(...els.map((e) => e.offsetTop)), end = Math.max(...els.map((e) => e.offsetTop + e.offsetHeight));
    return { top, h: end - top };
  });
  L.printW = prints.map((el) => [el.offsetWidth || 1, el.offsetHeight || 1]);
  L.vh = innerHeight; L.vw = innerWidth;
  updateKm();
}
// the km in each section's label matches the counter at the bottom when you arrive there
const kmLabels = [...document.querySelectorAll(".kmv")];
function updateKm() {
  if (!L.nature) return;
  for (const el of kmLabels) {
    const sec = L[el.dataset.at];
    const y = sec.top + Number(el.dataset.f) * Math.max(0, sec.h - innerHeight);
    el.textContent = "km " + (clamp(y / L.nature.top, 0, 1) * trailKm).toFixed(1);
  }
}
const near = (id, y, before = 1, after = 0) => y > L[id].top - innerHeight * before && y < L[id].top + L[id].h + innerHeight * after;

let lastY = 0, lifeIdle = false;
function onScroll(y) {
  lastY = y;
  // the valley's summit is reached when the photo sections take over
  const max = L.nature.top;
  const p = max > 0 ? clamp(y / max, 0, 1) : 0;
  valley.target = p;
  kmEl.textContent = (p * trailKm).toFixed(1);
  const alt = altAt(p);
  upEl.textContent = Math.round(alt);
  dot.setAttribute("cx", (p * 200).toFixed(1));
  dot.setAttribute("cy", (38 - ((alt - profLo) / (profHi - profLo)) * 34 - 2).toFixed(1));
  nameProgress = clamp(y / (innerHeight * 0.5), 0, 1);
  // the line under the name (I am a …), the eyebrow and the hint leave upwards with the first scroll
  // (only those lines move; the name itself stays put, its grains are placed from where it stands)
  hero.style.setProperty("--hy", reduced ? "0px" : (-Math.min(y, innerHeight) * 0.25).toFixed(1) + "px");
  hero.style.setProperty("--ho", (1 - smooth(0, innerHeight * 0.16, y)).toFixed(3));
  const local = y - L.about.top;
  if (local > -innerHeight * 0.8) lines.classList.add("on");
  if (near("about", y)) aboutKinetic(y);
  if (near("life", y, 1.2, 0.2)) { life(y); lifeIdle = false; } else if (!lifeIdle) { life(y); lifeIdle = true; }
  if (near("ridge", y, 1.2, 0.2)) stayUp(y);
  work(y);
  books(y);
  nature(y);
  food(y);
  // the photos cover the valley: stop drawing it; it comes back for the summit, seen from the top
  valley.paused = (y > L.nature.top + 2 && y < L.summit.top - innerHeight) || booksCover;
  valley.summit = y >= L.nature.top ? 1 : 0;
  const contactIn = clamp((y - (L.contact.top - innerHeight)) / innerHeight, 0, 1);
  valley.blur = Math.max(workBlur, smooth(0.15, 0.85, contactIn));
  const here = y + innerHeight * 0.5;
  navLinks.forEach((a, i) => {
    const sec = L.navSecs[i];
    a.classList.toggle("on", here >= sec.top && here < sec.top + sec.h);
  });
}

/* ---------------------------------------------------------------- more projects: rows reveal */
const workEl = document.getElementById("work");
const pjTrack = document.getElementById("pjTrack");
const pjBar = document.getElementById("pjBar");
const pjPanels = [...pjTrack.querySelectorAll(".pj")].map((el) => ({ el, win: el.querySelector(".win"), copy: el.querySelector(".pj-copy"), x: 0, w: 0 }));
let pjSpan = 0;
let pjW = 0, pjH = 0, workBlur = 0;
function pjLayout() {
  pjSpan = Math.max(0, pjTrack.scrollWidth - innerWidth);
  pjPanels.forEach((p) => { p.x = p.el.offsetLeft; p.w = p.el.offsetWidth; });
  if (innerWidth === pjW && Math.abs(innerHeight - pjH) < 160) return;   // phone URL bar: keep the page height steady
  pjW = innerWidth; pjH = innerHeight;
  // the section is as tall as the track is wide, plus a moment to hold at each end
  workEl.style.height = Math.round(pjSpan + innerHeight * 1.6) + "px";
  pjPanels.forEach((p) => { p.x = p.el.offsetLeft; p.w = p.el.offsetWidth; });
}
function work(y) {
  const top = L.work.top, h = L.work.h, vw = innerWidth;
  if (y < top - innerHeight || y > top + h) { workBlur = 0; return; }
  const hold = innerHeight * 0.3;
  const q = clamp((y - top - hold) / Math.max(1, h - innerHeight - hold * 2), 0, 1);
  // the valley behind the projects goes out of focus while they are on screen
  const enter = clamp((y - top + innerHeight) / innerHeight, 0, 1), leave = clamp((y - (top + h - innerHeight)) / innerHeight, 0, 1);
  workBlur = smooth(0.2, 0.9, enter) * (1 - smooth(0.1, 0.8, leave));
  const tx = q * pjSpan;
  pjTrack.style.transform = `translate3d(${(-tx).toFixed(1)}px,0,0)`;
  pjBar.style.setProperty("--p", q.toFixed(4));
  for (const p of pjPanels) {
    // d = how far this panel's centre is from the screen centre, in screen widths
    const d = (p.x + p.w / 2 - tx - vw / 2) / vw;
    const a = clamp(Math.abs(d), 0, 1.2);
    if (!reduced) {
      p.win.style.setProperty("--ry", (clamp(d, -1, 1) * -34).toFixed(2));
      p.win.style.setProperty("--rx", (a * 6).toFixed(2));
      p.win.style.setProperty("--ws", (1 - a * 0.16).toFixed(3));
      p.copy.style.setProperty("--cx", (d * 140).toFixed(1));
    }
    p.copy.style.setProperty("--co", (1 - smooth(0.25, 0.7, a)).toFixed(3));
    p.el.style.setProperty("--draw", (1 - smooth(0.05, 0.55, a)).toFixed(3));
  }
}
pjLayout();
// keyboard: tabbing to a link in an off-screen panel scrolls the page so that panel comes to the centre
pjTrack.addEventListener("focusin", (e) => {
  const p = pjPanels.find((x) => x.el.contains(e.target));
  if (!p || !pjSpan) return;
  const q = clamp((p.x + p.w / 2 - innerWidth / 2) / pjSpan, 0, 1);
  const hold = innerHeight * 0.3;
  const y = L.work.top + hold + q * (L.work.h - innerHeight - hold * 2);
  if (lenis) lenis.scrollTo(y, { immediate: true, force: true }); else scrollTo(0, y);
});

/* ---------------------------------------------------------------- about: the headline drifts across the valley */
const aboutLines = [...document.querySelectorAll(".about-big > span")];
const aboutDir = [-1, 1, -1, 1];
function aboutKinetic(y) {
  const top = L.about.top, h = L.about.h, vh = innerHeight;
  if (reduced || y < top - vh || y > top + h) return;
  const q = clamp((y - top + vh) / h, 0, 1);    // 0 arriving → 1 leaving
  aboutLines.forEach((l, i) => {
    // each line slides in from its own side, rests in the middle of the stop, then keeps drifting out
    const inn = 1 - easeInOut(smooth(0.0, 0.3, q));
    const out = smooth(0.72, 1, q);
    const x = aboutDir[i] * (inn * 34 + out * (16 + i * 6)) - aboutDir[i] * (q - 0.55) * 6;
    l.style.transform = `translate3d(${x.toFixed(2)}vw,0,0)`;
  });
}

/* ---------------------------------------------------------------- books: one 3D book at a time */
const booksEl = document.getElementById("books");
const booksPaper = booksEl.querySelector(".books-paper");
const booksInfo = booksEl.querySelector(".books-info");
const booksHead = booksEl.querySelector(".books-head");
const biN = document.getElementById("biN"), biT = document.getElementById("biT"), biA = document.getElementById("biA");
const shelf = new Shelf(document.getElementById("booksCanvas"));
const biOpen = document.getElementById("biOpen"), biOpenT = document.getElementById("biOpenT");
biOpen.addEventListener("click", () => shelf.toggle());
shelf.onToggle = (i, open) => {
  biOpen.setAttribute("aria-pressed", open);
  biOpenT.textContent = open ? "Close the book" : "Open the book";
};
let shelfLoading = null, shownBook = -1, booksCover = false;
function books(y) {
  const top = L.books.top, h = L.books.h;
  const enter = clamp((y - top + innerHeight) / innerHeight, 0, 1);          // section sliding in
  const leave = clamp((y - (top + h - innerHeight)) / innerHeight, 0, 1);    // sliding out
  const near = enter > 0 && leave < 1;
  const soon = y > top - innerHeight * 3;          // start loading three screens early
  if (soon && !shelfLoading) shelfLoading = shelf.load().catch((e) => console.error(e));
  shelf.active = near;
  const paperA = smooth(0.4, 1, enter);              // stays on to the end: Freedom below is paper too
  booksPaper.style.opacity = paperA.toFixed(3);
  booksCover = paperA > 0.999 && y < top + h;      // the paper hides the valley completely (only while the books are on screen)
  const q = clamp((y - top) / Math.max(1, h - innerHeight), 0, 1);
  shelf.setProgress(q);
  const idx = clamp(Math.round(shelf.target), 0, BOOKS.length - 1);
  const off = Math.abs(shelf.target - idx);
  booksInfo.style.opacity = (q > 0 && q < 1 ? 1 - smooth(0.2, 0.42, off) : 0).toFixed(3);
  booksHead.style.opacity = (smooth(0.5, 1, enter) * (1 - smooth(0, 0.5, leave))).toFixed(3);
  biOpen.style.opacity = booksInfo.style.opacity;
  biOpen.disabled = off > 0.12 || !(q > 0 && q < 1);
  if (idx !== shownBook) {
    shownBook = idx;
    biOpen.setAttribute("aria-pressed", "false");
    biOpenT.textContent = "Open the book";
    biN.textContent = String(idx + 1).padStart(2, "0");
    biT.textContent = BOOKS[idx].t;
    biA.textContent = BOOKS[idx].a;
  }
}

/* ---------------------------------------------------------------- flex type: letters thicken under the pointer */
const flexEls = [...document.querySelectorAll(".flex-type")].map((el) => {
  const text = el.dataset.text || el.textContent;
  el.textContent = "";
  const sr = document.createElement("span"); sr.className = "sr"; sr.textContent = text;   // what screen readers read
  el.appendChild(sr);
  const letters = [];
  text.split(" ").forEach((word, wi, arr) => {
    const w = document.createElement("span"); w.className = "ftw"; w.setAttribute("aria-hidden", "true");
    for (const ch of word) { const s = document.createElement("span"); s.className = "ft"; s.textContent = ch; w.appendChild(s); letters.push({ el: s, x: 0, y: 0, w: 100, h: 0 }); }
    el.appendChild(w);
    if (wi < arr.length - 1) el.appendChild(document.createTextNode(" "));
  });
  const f = { el, letters, px: null, py: null, inside: false, sweep: -1, swept: false, visible: false, r: 1 };
  el.addEventListener("pointerenter", () => { f.inside = true; });
  el.addEventListener("pointerleave", () => { f.inside = false; });
  el.addEventListener("pointermove", (e) => { f.px = e.clientX; f.py = e.clientY; f.inside = true; });
  new IntersectionObserver(([en]) => {
    f.visible = en.isIntersecting;
    if (en.intersectionRatio > 0.6 && !f.swept) { f.swept = true; f.sweep = performance.now(); }   // one wave so touch users see it
  }, { threshold: [0, 0.6] }).observe(el);
  return f;
});
function measureFlex(f) {
  // lay the title out once at the thin weight, then pin its line breaks: a word that grows bold
  // can then only push the line wider, never jump down to the next line
  f.el.querySelectorAll("br.ftbr").forEach((b) => b.replaceWith(document.createTextNode(" ")));
  f.el.style.whiteSpace = "";
  f.letters.forEach((l) => { l.el.style.setProperty("--w", 100); l.lw = 100; l.w = 100; });
  const words = [...f.el.querySelectorAll(".ftw")];
  let lastTop = null;
  words.forEach((w) => {
    const t = w.getBoundingClientRect().top;
    if (lastTop != null && t > lastTop + 4) {
      const sp = w.previousSibling;
      const br = document.createElement("br"); br.className = "ftbr";
      if (sp && sp.nodeType === 3) sp.replaceWith(br); else w.before(br);
    }
    lastTop = t;
  });
  f.el.style.whiteSpace = "nowrap";
  // letter centres are measured with every letter at the same weight, so widths changing under the pointer never feed back
  for (const l of f.letters) { const r = l.el.getBoundingClientRect(); l.x = r.left + r.width / 2; l.y = r.top + r.height / 2; }
  const fs = parseFloat(getComputedStyle(f.el).fontSize) || 100;
  f.r = fs * 0.55;
}
// Reads happen at the very start of a frame, before anything is written, so they never force a layout.
function readFlex() {
  for (const f of flexEls) if (f.visible) f.rect = f.el.getBoundingClientRect();
}
function drawFlex(now) {
  for (const f of flexEls) {
    if (!f.visible || !f.rect) continue;
    const rect = f.rect;
    if (Math.abs(rect.top - (f.top ?? 1e9)) > 0.5 || Math.abs(rect.left - (f.left ?? 1e9)) > 0.5) {
      // moved since last measure (scroll): shift cached centres instead of re-measuring
      if (f.top == null) measureFlex(f);   // first time or after a resize
      else { const dx = rect.left - f.left, dy = rect.top - f.top; for (const l of f.letters) { l.x += dx; l.y += dy; } }
      f.top = rect.top; f.left = rect.left;
    }
    let sx = null;
    if (f.sweep >= 0 && !reduced) {
      const t = (now - f.sweep) / 1500;
      if (t > 1) f.sweep = -1;
      else sx = rect.left - f.r + (rect.width + 2 * f.r) * easeInOut(t);
    }
    for (const l of f.letters) {
      let g = 0;
      if (f.inside && f.px != null) {
        const dx = (f.px - l.x) / f.r, dy = (f.py - l.y) / (f.r * 2.2);
        g = Math.exp(-(dx * dx + dy * dy));
      }
      if (sx != null) { const dx = (sx - l.x) / f.r; g = Math.max(g, Math.exp(-dx * dx)); }
      const tw = 100 + 800 * g;
      l.w += (tw - l.w) * 0.16;
      l.h += (g - l.h) * 0.16;
      const w = Math.round(l.w);
      if (w !== l.lw) { l.lw = w; l.el.style.setProperty("--w", w); l.el.style.setProperty("--h", Math.max(0, (l.h - 0.45) / 0.55).toFixed(2)); }
    }
  }
}
document.fonts && document.fonts.ready.then(() => flexEls.forEach((f) => { measureFlex(f); f.top = null; f.remeasured = true; }));

/* ---------------------------------------------------------------- outside: a drifting collage */
const natureEl = document.getElementById("nature");
const NDEPTH = [0.6, 0.95, 1.25, 0.5, 0.35, 0.85, 0.42, 1.15, 0.7, 1.3, 0.55, 1.0, 0.8, 1.2];
const nPhotos = [...natureEl.querySelectorAll(".np")].map((el, i) => {
  const d = NDEPTH[i] ?? 0.6;
  el.style.setProperty("--z", d > 0.8 ? 4 : 2);       // near photos float above the title, far ones sit behind it
  return { el, d };
});
let nMouse = { x: 0, y: 0, tx: 0, ty: 0 }, nQ = -1, nOn = false;
natureEl.addEventListener("pointermove", (e) => { nMouse.tx = e.clientX / innerWidth - 0.5; nMouse.ty = e.clientY / innerHeight - 0.5; });
function nature(y) {
  const top = L.nature.top, h = L.nature.h;
  nOn = y > top - innerHeight && y < top + h;
  nQ = clamp((y - top + innerHeight) / (h), 0, 1);     // 0 as it slides in → 1 as it leaves
}
function drawNature() {
  if (!nOn) return;
  nMouse.x += (nMouse.tx - nMouse.x) * 0.06;
  nMouse.y += (nMouse.ty - nMouse.y) * 0.06;
  const vh = innerHeight, q = nQ;
  nPhotos.forEach((p, i) => {
    // each photo crosses the screen at its own speed: far ones slowly, near ones fast
    const drift = reduced ? 0 : (0.55 - q) * vh * 2.2 * p.d;
    const a0 = i < 7 ? 0.12 + i * 0.025 : 0.3 + (i - 7) * 0.03;      // the second wave arrives later from below
    const appear = reduced ? 1 : smooth(a0, a0 + 0.18, q);
    const mx = reduced ? 0 : -nMouse.x * 46 * p.d, my = reduced ? 0 : -nMouse.y * 30 * p.d;
    p.el.style.setProperty("--mx", mx.toFixed(1) + "px");
    p.el.style.setProperty("--my", (drift + my).toFixed(1) + "px");
    p.el.style.setProperty("--s", (0.86 + 0.14 * appear).toFixed(3));
    p.el.style.setProperty("--o", appear.toFixed(3));
  });
}

/* ---------------------------------------------------------------- photos: click to enlarge */
// A photo in Freedom or Fuel grows from where it sits to 2–3× its size in the middle of the screen,
// over a dimmed page. Click, Esc or scrolling puts it back.
let zoomed = null;
function openZoom(img) {
  if (zoomed) return;
  const fig = img.closest("figure");
  const r = img.getBoundingClientRect();
  const w = img.offsetWidth, h = img.offsetHeight;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const rot = parseFloat(getComputedStyle(fig).getPropertyValue("--r")) || 0;
  const s = Math.max(1.2, Math.min(3, (innerWidth * 0.88) / w, (innerHeight * 0.84) / h));
  const back = document.createElement("div"); back.className = "zoom-back";
  const big = document.createElement("img"); big.className = "zoom-img"; big.src = img.currentSrc || img.src; big.alt = img.alt;
  Object.assign(big.style, { width: w + "px", height: h + "px", left: cx - w / 2 + "px", top: cy - h / 2 + "px", transform: `rotate(${rot}deg)` });
  const cap = document.createElement("p"); cap.className = "zoom-cap"; cap.textContent = img.alt;
  document.body.append(back, big, cap);
  // phones show a 480px copy in the collage; enlarged, swap in the full photo once it has loaded
  if (img.currentSrc && img.currentSrc !== img.src) {
    const full = new Image(); full.src = img.src;
    full.decode().then(() => { if (big.isConnected) big.src = full.src; }).catch(() => {});
  }
  img.style.visibility = "hidden";
  if (lenis) lenis.stop();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    back.classList.add("on"); cap.classList.add("on");
    big.style.transform = `translate(${innerWidth / 2 - cx}px, ${innerHeight / 2 - cy}px) scale(${s})`;
  }));
  zoomed = { img, big, back, cap, rot };
  big.addEventListener("click", closeZoom);
  back.addEventListener("click", closeZoom);
}
function closeZoom() {
  if (!zoomed) return;
  const { img, big, back, cap, rot } = zoomed;
  zoomed = null;
  big.style.transform = `rotate(${rot}deg)`;
  back.classList.remove("on"); cap.classList.remove("on");
  const done = () => { img.style.visibility = ""; big.remove(); back.remove(); cap.remove(); };
  big.addEventListener("transitionend", done, { once: true });
  setTimeout(done, 700);
  if (lenis) lenis.start();
}
document.querySelectorAll("#nature .np img, #food .pr img").forEach((img) => {
  img.tabIndex = 0;
  img.setAttribute("role", "button");
  img.setAttribute("aria-label", "Enlarge photo: " + img.alt);
  img.addEventListener("click", () => openZoom(img));
  img.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openZoom(img); } });
});
addEventListener("keydown", (e) => { if (e.key === "Escape") closeZoom(); });
addEventListener("wheel", () => closeZoom(), { passive: true });
addEventListener("touchmove", () => closeZoom(), { passive: true });

/* ---------------------------------------------------------------- fuel: prints dropped onto the table */
const foodEl = document.getElementById("food");
const prints = [...foodEl.querySelectorAll(".pr")];
const fcN = document.getElementById("fcN"), fcT = document.getElementById("fcT");
// where each print comes to rest: offset from the centre in % of the viewport, and its tilt
const REST = [[2, -14, -3], [-33, -12, -7], [33, -16, 6], [-14, 18, 4], [14, 20, -5], [-38, 24, 7], [2, 30, -2], [36, 26, 5], [-2, 6, 3]];
const FROM = [[0, 0, 0], [-60, 120, -24], [30, 130, 18], [80, 110, -16], [-20, 140, 22], [-90, 100, -20], [10, 150, 26], [70, 120, -14], [-40, 140, 18]];
let fShown = -1;
function food(y) {
  const top = L.food.top, h = L.food.h, vw = innerWidth, vh = innerHeight;
  if (y < top - vh * 1.5 || y > top + h) return;
  const q = clamp((y - top) / Math.max(1, h - vh), 0, 1);
  const mobile = vw < 760;
  const sx = mobile ? 0.55 : 1, sy = mobile ? 0.75 : 1;
  let shown = 0;
  prints.forEach((el, i) => {
    const [rx, ry, rr] = REST[i];
    const x = (rx * sx * vw) / 100, yy = (ry * sy * vh) / 100;
    if (i === 0) {
      // the opening photo fills the screen, then shrinks into a print with a white border and tilts onto the table
      const t = reduced ? 1 : easeInOut(smooth(0.0, 0.13, q));
      const [w, hh] = L.printW[0];
      const S = Math.max(vw / w, vh / hh) * 1.04;
      const s = S + (1 - S) * t;
      el.style.setProperty("--s", s.toFixed(4));
      el.style.setProperty("--x", ((x * t) / s).toFixed(1) + "px");      // translate is inside the scale, so divide
      el.style.setProperty("--y", ((yy * t) / s).toFixed(1) + "px");
      el.style.setProperty("--r", (rr * t).toFixed(2) + "deg");
      el.style.setProperty("--k", t.toFixed(3));
      el.style.setProperty("--ko", smooth(0.75, 1, t).toFixed(3));   // caption only once it is print-sized
      el.style.setProperty("--lift", (1 - t).toFixed(3));
      el.style.setProperty("--o", 1);
      el.style.setProperty("--z", 1);
      return;
    }
    const a = 0.15 + (i - 1) * 0.095;
    const t = reduced ? (q >= a ? 1 : 0) : smooth(a, a + 0.085, q);
    const e = 1 - Math.pow(1 - t, 3);                  // falls fast, settles slowly
    const [fx, fy, fr] = FROM[i];
    const land = 1 - smooth(0.82, 1, t);               // a little lift just before it touches down
    el.style.setProperty("--x", (x + (fx * vw) / 100 * (1 - e)).toFixed(1) + "px");
    el.style.setProperty("--y", (yy + (fy * vh) / 100 * (1 - e)).toFixed(1) + "px");
    el.style.setProperty("--r", (rr + fr * (1 - e)).toFixed(2) + "deg");
    el.style.setProperty("--s", (1 + 0.1 * land).toFixed(3));
    el.style.setProperty("--lift", land.toFixed(3));
    el.style.setProperty("--o", t > 0 ? 1 : 0);
    el.style.setProperty("--z", i + 1);
    if (t > 0.5) shown = i;
  });
  if (shown !== fShown) {
    fShown = shown;
    fcN.textContent = String(shown + 1).padStart(2, "0");
    fcT.textContent = prints[shown].querySelector("figcaption").textContent;
  }
}

let lenis = null;
if (window.Lenis && !reduced) {
  // On touch screens the page is short in pixels, so a native flick shot through whole stops of the
  // trail. Lenis takes over the swipe there too: a calmer finger (0.8×) and a shorter glide.
  lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 0.85, syncTouch: true, syncTouchLerp: 0.08, touchMultiplier: 0.8, touchInertiaMultiplier: 20 });
  lenis.on("scroll", ({ scroll }) => onScroll(scroll));
  document.querySelectorAll('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    if (!opening.classList.contains("gone")) return;           // still opening: the trail is not ready yet
    const id = a.getAttribute("href"), target = document.querySelector(id);
    lenis.scrollTo(target, { duration: 2.4, onComplete: () => {
      target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    } });
    history.replaceState(null, "", id);
  }));
  lenis.stop();
} else {
  addEventListener("scroll", () => onScroll(scrollY), { passive: true });
}

/* ---------------------------------------------------------------- seasons and the time of day */
// Every day the trail is in the next season: summer, autumn, winter, spring, summer… At the
// bottom of the page you can pick another one (kept for this visit only). The light follows
// the visitor's own clock: dawn, day, golden hour, dusk and a moonlit night.
const SEASONS = ["summer", "autumn", "winter", "spring"];
const dayIndex = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
const todaySeason = ((dayIndex % 4) + 4) % 4;
let season = todaySeason;
try { const v = sessionStorage.getItem("season"); if (v !== null && SEASONS[+v]) season = +v; } catch (e) {}
const qs = new URLSearchParams(location.search);
if (SEASONS.includes(qs.get("season"))) season = SEASONS.indexOf(qs.get("season"));
valley.setSeason(season, true);
const seasonBtns = [...document.querySelectorAll(".season-btn")];
document.getElementById("seasonToday").textContent = `Today it is ${SEASONS[todaySeason]}.`;
function showSeason() { seasonBtns.forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.season === season))); }
showSeason();
seasonBtns.forEach((b) => b.addEventListener("click", () => {
  season = +b.dataset.season;
  valley.setSeason(season);
  try { sessionStorage.setItem("season", String(season)); } catch (e) {}
  showSeason();
}));
const todLabel = document.getElementById("todLabel");
function applyTime() {
  const d = new Date();
  let h = d.getHours() + d.getMinutes() / 60;
  if (qs.has("tod")) h = Number(qs.get("tod")) || 0;
  valley.setTimeOfDay(h);
  const name = h < 5 || h >= 22 ? "Moonlight" : h < 9 ? "Morning light" : h < 16.5 ? "Daylight" : h < 19.5 ? "Golden hour" : "Dusk";
  const hh = String(Math.floor(h)).padStart(2, "0"), mm = String(Math.floor((h % 1) * 60)).padStart(2, "0");
  todLabel.textContent = `${name} · ${hh}:${mm} your time`;
}
setInterval(applyTime, 60000);

/* ---------------------------------------------------------------- mobile menu */
const menuBtn = document.getElementById("menuBtn"), mobileMenu = document.getElementById("mobileMenu");
function setMenu(open) {
  menuBtn.setAttribute("aria-expanded", String(open));
  if (open) { mobileMenu.hidden = false; requestAnimationFrame(() => mobileMenu.classList.add("open")); if (lenis) lenis.stop(); }
  else { mobileMenu.classList.remove("open"); setTimeout(() => { if (!mobileMenu.classList.contains("open")) mobileMenu.hidden = true; }, 380); if (lenis && opening.classList.contains("gone")) lenis.start(); }
}
menuBtn.addEventListener("click", () => setMenu(menuBtn.getAttribute("aria-expanded") !== "true"));
// capture: close (and restart smooth scrolling) before the link's own scroll handler runs
mobileMenu.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => setMenu(false), { capture: true }));
addEventListener("keydown", (e) => { if (e.key === "Escape" && menuBtn.getAttribute("aria-expanded") === "true") setMenu(false); });

/* ---------------------------------------------------------------- frame loop */
let dive = null;   // {t0, dur}
let looping = false;
function startLoop() { if (!looping) { looping = true; requestAnimationFrame(loop); } }
function loop(now) {
  readFlex();
  if (lenis) lenis.raf(now);
  if (!opening.classList.contains("gone")) paintCounter(now);
  if (dive) {
    const t = clamp((now - dive.t0) / dive.dur, 0, 1);
    valley.intro = 1 - easeInOut(t);
    if (t >= 1) { dive = null; valley.intro = 0; }
  }
  valley.render();
  drawName(now);
  shelf.render();
  drawNature();
  drawFlex(now);
  requestAnimationFrame(loop);
}

/* ---------------------------------------------------------------- boot */
async function boot() {
  html.classList.add("opening-on");
  // the valley starts loading at once, alongside the profile and the fonts (it is the long pole)
  const valleyLoading = valley.load();
  valleyLoading.catch(() => {});            // a failure is handled where it is awaited, below
  const trail = await fetch("assets/valley/trail.json").then((r) => r.json());
  // distance-normalised altitude profile: trailhead → valley → summit
  const tr = trail.trail;
  profile = tr.map((p, i) => [(i / (tr.length - 1)) * 0.82, BASE_ALT + p[2]]);
  profile.push([1, BASE_ALT + trail.summit[2]]);
  profLo = profile[0][1]; profHi = Math.max(...profile.map((p) => p[1]));
  trailKm = (tr[tr.length - 1][1] - tr[0][1]) / 1000 + 1.2;
  updateKm();
  opPath.setAttribute("d", profilePath(600, 120, 10));
  line.setAttribute("d", profilePath(200, 40, 2));
  startLoop();

  // the font stylesheet loads without blocking the first paint; wait for it before drawing the name
  const fontLink = document.querySelector('link[href*="fonts.googleapis.com/css2"]');
  if (fontLink && fontLink.media !== "all") await new Promise((r) => { fontLink.addEventListener("load", r, { once: true }); setTimeout(r, 4000); });
  await document.fonts.load("500 100px Fraunces");
  await valleyLoading;
  loaded = 1;
  // let the line finish its stroke and rest a beat on the summit before the curtain lifts
  if (!reduced) { await counterFull; await new Promise((r) => setTimeout(r, 380)); }
  applyTime();
  layoutName();
  addEventListener("resize", () => { if (layoutName() && scramble >= 1) buildGrains(); });

  // curtain lifts, camera dives, name settles out of the glyphs
  opening.classList.add("lift");
  html.classList.remove("opening-on");
  if (reduced) { valley.intro = 0; buildGrains(); html.classList.add("name-in"); }
  else {
    dive = { t0: performance.now(), dur: 3600 };
    setTimeout(() => { scrambleStart = performance.now(); html.classList.add("name-in"); }, 1700);
  }
  setTimeout(() => {
    opening.classList.add("gone");
    if (lenis) lenis.start();
    onScroll(lenis ? lenis.scroll : scrollY);
    if (!reduced) setInterval(() => { if (!document.hidden) scrambleTo(ROLES[++roleIx % ROLES.length]); }, 2600);
  }, reduced ? 0 : 1300);

  // skip: a click or key during the dive lands at the trailhead quickly
  const skip = () => { if (dive) dive.dur = Math.max(400, performance.now() - dive.t0 + 400); scrambleStart = Math.min(scrambleStart, performance.now()); };
  addEventListener("pointerdown", skip, { once: true });
  addEventListener("keydown", skip, { once: true });
}



boot().catch((e) => {
  // no WebGL or an asset failed: show the page anyway, scrollable, with the name as text
  console.error(e);
  opening.classList.add("gone");
  html.classList.remove("opening-on");
  html.classList.add("name-in");
  document.body.classList.add("no-webgl");
  if (lenis) lenis.start();
  startLoop();
  measure(); onScroll(lenis ? lenis.scroll : scrollY);
});

let resizeRaf = 0;
addEventListener("resize", () => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    pjLayout();
    flexEls.forEach((f) => { f.top = null; });
    measure();
    onScroll(lenis ? lenis.scroll : scrollY);
  });
});
document.fonts && document.fonts.ready.then(() => { pjW = 0; pjLayout(); measure(); onScroll(lenis ? lenis.scroll : scrollY); });
measure();

