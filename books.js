/* Books: real 3D books (boards, spine, page block) with the real covers.
   Like the A24 discs: one book fills the screen, flows up from below, turns to show its cover,
   holds, then spins away as the next one arrives. Scroll drives it; the motion is eased every frame. */
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const BOOKS = [
  { t: "The Diary of a CEO", a: "Steven Bartlett", img: "diary-of-a-ceo", d: 0.2, art: "buckets",
    q: "Fill your buckets in order: knowledge, skills, network, resources, reputation." },
  { t: "The Psychology of Money", a: "Morgan Housel", img: "psychology-of-money", d: 0.17, art: "compound",
    q: "Time is the most powerful force in investing." },
  { t: "Atomic Habits", a: "James Clear", img: "atomic-habits", d: 0.2, art: "votes",
    q: "Every action is a vote for the person you want to become." },
  { t: "Can't Hurt Me", a: "David Goggins", img: "cant-hurt-me", d: 0.24, art: "crowd",
    q: "Be uncommon amongst uncommon people." },
  { t: "Never Finished", a: "David Goggins", img: "never-finished", d: 0.22, art: "head",
    q: "Your mind is the strongest weapon you own." },
];

function edgeColor(img) {
  // average of the cover's left strip: the spine and back take the cover's own colour
  const c = document.createElement("canvas");
  c.width = 16; c.height = 64;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, img.naturalWidth * 0.08, img.naturalHeight, 0, 0, 16, 64);
  const d = g.getImageData(0, 0, 16, 64).data;
  let r = 0, gg = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
  const n = d.length / 4;
  return [r / n, gg / n, b / n];
}

function spineTexture(book, rgb) {
  const c = document.createElement("canvas");
  c.width = 160; c.height = 1280;
  const g = c.getContext("2d");
  g.fillStyle = `rgb(${rgb.map(Math.round).join(",")})`;
  g.fillRect(0, 0, c.width, c.height);
  const lum = (0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2]) / 255;
  const ink = lum > 0.55 ? "#1d1a24" : "#fbf6ee";
  g.fillStyle = ink;
  g.save();
  g.translate(c.width / 2, 70);
  g.rotate(Math.PI / 2);                    // English spines read top to bottom
  g.textBaseline = "middle";
  g.font = `500 64px Fraunces`;
  g.fillText(book.t, 0, 0, 860);
  g.font = `400 30px "JetBrains Mono"`;
  g.textAlign = "right";
  g.fillText(book.a.toUpperCase(), 1140, 0, 300);
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Page edges: soft, fairly wide lines running along the pages (not across), so they don't shimmer
// as the book turns. `vertical` = lines along the texture's v axis (fore-edge); otherwise along u.
function pagesTexture(vertical) {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#f1e9dc";
  g.fillRect(0, 0, 256, 256);
  let s = 3;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 46; i++) {
    const p = (i + rnd() * 0.6) / 46 * 256;
    g.fillStyle = `rgba(160,140,118,${0.08 + rnd() * 0.1})`;
    if (vertical) g.fillRect(p, 0, 2.2, 256); else g.fillRect(0, p, 256, 2.2);
  }
  g.filter = "blur(0.8px)";
  g.drawImage(c, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// The open spread: the left page names the book, the right page carries its one line.
// Paper colour, a soft shadow into the gutter, the line set large in Fraunces italic.
function pageTexture(book, side, aspect) {
  const Wc = 900, Hc = Math.round(900 / aspect);
  const c = document.createElement("canvas");
  c.width = Wc; c.height = Hc;
  const g = c.getContext("2d");
  g.fillStyle = "#f6efe3"; g.fillRect(0, 0, Wc, Hc);
  // paper grain
  let s = side === "r" ? 11 : 5;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(120,100,80,${rnd() * 0.05})`; g.fillRect(rnd() * Wc, rnd() * Hc, 1.5, 1.5); }
  // gutter shadow: the page curves down into the spine
  const gx = side === "r" ? 0 : Wc;
  const grad = g.createLinearGradient(gx, 0, side === "r" ? 150 : Wc - 150, 0);
  grad.addColorStop(0, "rgba(90,70,50,0.28)"); grad.addColorStop(0.35, "rgba(90,70,50,0.08)"); grad.addColorStop(1, "rgba(90,70,50,0)");
  g.fillStyle = grad; g.fillRect(0, 0, Wc, Hc);
  g.fillStyle = "#2a2430"; g.textAlign = "center";
  if (side === "l") {
    const n = BOOKS.indexOf(book) + 1;
    g.font = `400 24px "JetBrains Mono"`;
    g.fillStyle = "#9a8f84";
    g.fillText(`NO. ${String(n).padStart(2, "0")} · FROM THE SHELF`, Wc / 2, Hc * 0.1);
    drawArt(g, book.art, Wc / 2, Hc * 0.42, Wc * 0.7, Hc * 0.44, n);
    g.fillStyle = "#2a2430";
    g.font = `500 52px Fraunces`;
    wrap(g, book.t, Wc / 2, Hc * 0.75, Wc * 0.78, 58);
    g.font = `400 24px "JetBrains Mono"`;
    g.fillStyle = "#d23c6e";
    g.fillText(book.a.toUpperCase(), Wc / 2, Hc * 0.75 + (lines(g, book.t, Wc * 0.78).length > 1 ? 120 : 62));
  } else {
    g.font = `italic 300 150px Fraunces`;
    g.fillStyle = "#d23c6e";
    g.fillText("“", Wc / 2, Hc * 0.3);
    g.fillStyle = "#2a2430";
    let size = 76;
    g.font = `italic 400 ${size}px Fraunces`;
    // shrink until the line fits in five rows
    while (lines(g, book.q, Wc * 0.74).length > 5 && size > 44) { size -= 4; g.font = `italic 400 ${size}px Fraunces`; }
    const ls = lines(g, book.q, Wc * 0.74);
    const lh = size * 1.18, y0 = Hc * 0.52 - (ls.length - 1) * lh / 2;
    ls.forEach((l, i) => g.fillText(l, Wc / 2, y0 + i * lh));
    g.strokeStyle = "#d23c6e"; g.lineWidth = 3;
    g.beginPath(); g.moveTo(Wc / 2 - 40, y0 + ls.length * lh + 10); g.lineTo(Wc / 2 + 40, y0 + ls.length * lh + 10); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// Small ink drawings for the left page, one per book, drawn with a slightly unsteady hand.
function drawArt(g, kind, cx, cy, w, h, seed) {
  let s = seed * 97 + 13;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const INK = "#2a2430", RASP = "#d23c6e";
  // a hand-drawn polyline: two passes with a little jitter, like a pen going over a line twice
  const pen = (pts, color = INK, width = 4, close = false) => {
    g.strokeStyle = color; g.lineCap = "round"; g.lineJoin = "round";
    for (let pass = 0; pass < 2; pass++) {
      g.lineWidth = pass ? width * 0.45 : width;
      g.globalAlpha = pass ? 0.55 : 0.9;
      g.beginPath();
      pts.forEach(([x, y], i) => { const jx = (rnd() - 0.5) * 2.2, jy = (rnd() - 0.5) * 2.2; i ? g.lineTo(x + jx, y + jy) : g.moveTo(x + jx, y + jy); });
      if (close) g.closePath();
      g.stroke();
    }
    g.globalAlpha = 1;
  };
  const curve = (f, x0, x1, steps = 40) => Array.from({ length: steps + 1 }, (_, i) => { const t = i / steps; return [x0 + (x1 - x0) * t, f(t)]; });
  const label = (t, x, y, color = "#6f655c", size = 20) => { g.font = `400 ${size}px "JetBrains Mono"`; g.fillStyle = color; g.textAlign = "center"; g.fillText(t, x, y); };
  const L = cx - w / 2, T = cy - h / 2;

  if (kind === "buckets") {
    // five buckets filled in order: the first is full, the last has barely started
    const names = ["knowledge", "skills", "network", "resources", "reputation"];
    const bw = w / 5.6, gap = (w - bw * 5) / 4;
    names.forEach((nm, i) => {
      const x = L + i * (bw + gap), yTop = cy - h * 0.12, yBot = cy + h * 0.22;
      const fill = [0.92, 0.7, 0.48, 0.28, 0.1][i];
      const lvl = yBot - (yBot - yTop) * fill;
      const inset = (y) => (y - yTop) / (yBot - yTop) * bw * 0.14;
      g.fillStyle = i === 0 ? "rgba(210,60,110,0.85)" : "rgba(210,60,110,0.35)";
      g.beginPath(); g.moveTo(x + inset(lvl), lvl); g.lineTo(x + bw - inset(lvl), lvl); g.lineTo(x + bw - bw * 0.14, yBot); g.lineTo(x + bw * 0.14, yBot); g.closePath(); g.fill();
      pen([[x, yTop], [x + bw * 0.14, yBot], [x + bw - bw * 0.14, yBot], [x + bw, yTop]], INK, 4);
      pen(curve((t) => yTop - Math.sin(t * Math.PI) * bw * 0.45, x + bw * 0.08, x + bw * 0.92, 16), INK, 3);
      label(nm, x + bw / 2, yBot + 38, "#6f655c", 17);
      label(String(i + 1), x + bw / 2, yTop - bw * 0.62, RASP, 22);
    });
    pen(curve((t) => cy - h * 0.42 + Math.sin(t * Math.PI) * -14, L + bw * 0.5, L + w - bw * 0.5, 30), INK, 2.5);
    pen([[L + w - bw * 0.5 - 16, cy - h * 0.42 - 10], [L + w - bw * 0.5, cy - h * 0.42], [L + w - bw * 0.5 - 18, cy - h * 0.42 + 9]], INK, 2.5);
  } else if (kind === "compound") {
    // the same small amount, left alone: a line that hardly moves for years, then climbs
    const x0 = L + 20, x1 = L + w - 10, y0 = cy + h * 0.38, y1 = cy - h * 0.42;
    pen([[x0, y1], [x0, y0], [x1, y0]], INK, 3.5);
    const f = (t) => y0 - (Math.exp(t * 4.2) - 1) / (Math.exp(4.2) - 1) * (y0 - y1) * 0.96;
    pen(curve(f, x0, x1, 60), RASP, 5);
    for (let i = 1; i <= 9; i++) { const t = i / 10; g.fillStyle = INK; g.beginPath(); g.arc(x0 + (x1 - x0) * t, f(t), 5, 0, Math.PI * 2); g.fill(); }
    label("time →", x1 - 60, y0 + 34);
    g.save(); g.translate(x0 - 26, y1 + 70); g.rotate(-Math.PI / 2); label("money", 0, 0); g.restore();
  } else if (kind === "votes") {
    // a page of tally boxes: most days ticked, a few missed, never twice in a row
    const cols = 10, rows = 6, cw = w / cols, ch = h * 0.8 / rows;
    const missed = new Set([7, 23, 38, 51]);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c, x = L + c * cw + cw * 0.18, y = T + h * 0.08 + r * ch, sz = Math.min(cw, ch) * 0.62;
      pen([[x, y], [x + sz, y], [x + sz, y + sz], [x, y + sz]], INK, 2.5, true);
      if (!missed.has(i)) pen([[x + sz * 0.18, y + sz * 0.55], [x + sz * 0.42, y + sz * 0.8], [x + sz * 0.9, y + sz * 0.12]], i > 54 ? RASP : INK, 4);
    }
    label("one vote a day", cx, T + h * 0.98, RASP, 20);
  } else if (kind === "crowd") {
    // rows of little figures, and one who stands taller, in colour
    const cols = 9, rows = 4, cw = w / cols, rh = h * 0.86 / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const odd = r === 1 && c === 5;
      const x = L + c * cw + cw / 2 + (r % 2 ? cw * 0.25 : 0) - cw * 0.12, y = T + h * 0.14 + r * rh;
      const k = odd ? 1.45 : 1, col = odd ? RASP : INK;
      if (odd) { g.fillStyle = "rgba(210,60,110,0.18)"; g.beginPath(); g.arc(x, y + 18 * k, 46, 0, Math.PI * 2); g.fill(); }
      // a little bust: head and shoulders, the odd one out drawn bigger and in colour
      const lift = odd ? 14 : 0;
      g.fillStyle = col; g.globalAlpha = odd ? 1 : 0.85;
      g.beginPath(); g.arc(x, y - 4 * k - lift, 8.5 * k, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.ellipse(x, y + 22 * k - lift, 15 * k, 13 * k, 0, Math.PI, 0); g.fill();
      g.globalAlpha = 1;
    }
  } else if (kind === "head") {
    // a head in profile with a mountain inside it, and a tiny runner near the top
    const sx = w / 520, sy = h / 420, P = (x, y) => [L + x * sx, T + y * sy];
    const head = [[150, 400], [150, 330], [110, 300], [96, 250], [104, 200], [92, 178], [118, 150], [120, 110], [150, 60], [215, 22], [300, 14], [380, 40], [430, 100], [440, 170], [425, 240], [395, 290], [380, 330], [385, 400]].map(([x, y]) => P(x, y));
    pen(head, INK, 4);
    const mtn = [[170, 300], [215, 230], [245, 255], [300, 140], [335, 190], [360, 165], [405, 250]].map(([x, y]) => P(x, y));
    g.fillStyle = "rgba(79,143,120,0.28)"; g.beginPath(); mtn.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.lineTo(...P(405, 300)); g.lineTo(...P(170, 300)); g.fill();
    pen(mtn, INK, 3.5);
    pen([P(300, 140), P(300, 100), P(326, 110), P(300, 120)], RASP, 3);
    const [rx, ry] = P(282, 172);
    g.fillStyle = RASP; g.beginPath(); g.arc(rx, ry, 7, 0, Math.PI * 2); g.fill();
    pen([P(170, 300), P(200, 288), P(232, 262), P(262, 232), P(282, 178)], RASP, 2.5);
  }
  g.textAlign = "center";
}

function lines(g, text, maxW) {
  const words = text.split(" "), out = [];
  let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (g.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; }
  if (cur) out.push(cur);
  return out;
}
function wrap(g, text, x, y, maxW, lh) { lines(g, text, maxW).forEach((l, i) => g.fillText(l, x, y + i * lh)); }

export class Shelf {
  constructor(canvas) {
    this.canvas = canvas;
    this.f = -0.5;          // eased position along the shelf (index of the book in front)
    this.target = -0.5;
    this.pointer = new THREE.Vector2();
    this.active = false;
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.clock = new THREE.Clock();
  }

  async load(base = "assets/books/") {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NoToneMapping;
    const scene = this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.55;
    const key = new THREE.DirectionalLight(0xfff4e6, 1.6);
    key.position.set(-2.5, 3, 4);
    scene.add(key, new THREE.AmbientLight(0xffffff, 0.35));
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    this.camera.position.set(0, 0, 4.2);

    await document.fonts.load("500 64px Fraunces");
    const loader = new THREE.TextureLoader();
    const edgeV = new THREE.MeshStandardMaterial({ map: pagesTexture(true), roughness: 0.9 });
    const edgeH = new THREE.MeshStandardMaterial({ map: pagesTexture(false), roughness: 0.9 });
    const inner = new THREE.MeshStandardMaterial({ color: 0xf2ebdf, roughness: 0.9 });

    this.books = await Promise.all(BOOKS.map(async (b) => {
      const tex = await loader.loadAsync(base + b.img + ".webp");
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy());
      const img = tex.image;
      const aspect = img.naturalWidth / img.naturalHeight;
      const H = 1.5, W = H * aspect, D = b.d, T = 0.014;
      const rgb = edgeColor(img);
      const boardMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(`rgb(${rgb.map(Math.round).join(",")})`).multiplyScalar(0.92), roughness: 0.55 });
      const coverMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0 });
      const spineMat = new THREE.MeshStandardMaterial({ map: spineTexture(b, rgb), roughness: 0.5 });

      const g = new THREE.Group();
      // The book opens at the middle: the page block is two halves. The top half and the front
      // board hang on a hinge along the spine (x = −W/2, z = 0) and swing over to the left; the
      // bottom half stays on the back board. Inner faces carry the spread.
      const Db = D - 2 * T - 0.006, half = Db / 2;
      const right = new THREE.Mesh(new THREE.BoxGeometry(W - 0.035, H - 0.05, half), [edgeV, edgeV, edgeH, edgeH, inner, inner]);
      right.position.set(0.012, 0, -half / 2);
      const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, T), [boardMat, boardMat, boardMat, boardMat, inner, boardMat]);
      back.position.z = -D / 2 + T / 2;
      const spine = new THREE.Mesh(new THREE.BoxGeometry(T, H - 0.006, D - 0.006), [boardMat, spineMat, boardMat, boardMat, boardMat, boardMat]);
      spine.position.x = -W / 2 + T / 2 - 0.003;
      const hinge = new THREE.Group();
      hinge.position.set(-W / 2, 0, 0);
      const left = new THREE.Mesh(new THREE.BoxGeometry(W - 0.035, H - 0.05, half), [edgeV, edgeV, edgeH, edgeH, inner, inner]);
      left.position.set(W / 2 + 0.012, 0, half / 2);
      const front = new THREE.Mesh(new THREE.BoxGeometry(W, H, T), [boardMat, boardMat, boardMat, boardMat, coverMat, inner]);
      front.position.set(W / 2, 0, D / 2 - T / 2);
      hinge.add(left, front);
      // the spread: right page on top of the bottom half, left page under the top half (faces up once open)
      const pageGeo = new THREE.PlaneGeometry(W - 0.05, H - 0.07);
      const pageMat = (side) => new THREE.MeshBasicMaterial({ map: pageTexture(b, side, aspect) });   // true paper colour, not washed out by the lights
      const rightPage = new THREE.Mesh(pageGeo, pageMat("r"));
      rightPage.position.set(0.012, 0, 0.0015);
      const leftPage = new THREE.Mesh(pageGeo, pageMat("l"));
      leftPage.position.set(W / 2 + 0.012, 0, -0.0015);
      leftPage.rotation.y = Math.PI;
      hinge.add(leftPage);
      // a few loose leaves that riffle over as it opens
      const leaves = [0, 1, 2].map((k) => {
        const pivot = new THREE.Group();
        pivot.position.set(-W / 2, 0, 0.002 + k * 0.001);
        const leaf = new THREE.Mesh(pageGeo, new THREE.MeshBasicMaterial({ color: 0xefe6d6, side: THREE.DoubleSide }));
        leaf.position.x = W / 2 + 0.012;
        pivot.add(leaf);
        pivot.visible = false;
        g.add(pivot);
        return pivot;
      });
      g.add(right, back, spine, hinge, rightPage);
      const holder = new THREE.Group();
      holder.add(g);
      holder.visible = false;
      scene.add(holder);
      return { holder, g, W, H, D, hinge, spine, leaves, open: 0, want: 0 };
    }));
    this.resize();
    addEventListener("resize", () => this.resize());
    addEventListener("pointermove", (e) => {
      this.pointer.set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1);
      if (this.active) this.canvas.style.cursor = this.hit(e) >= 0 ? "pointer" : "";
    });
    // click the book in front to open it at the middle; click again (or move on) to close it
    this.canvas.addEventListener("click", (e) => { const i = this.hit(e); if (i >= 0) this.toggle(i); });
    this.ray = new THREE.Raycaster();
    this.ready = true;
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.narrow = w / h < 0.85;
    // on a phone the book sits higher and a little smaller, so the title fits below it
    this.camera.position.z = this.narrow ? 6.4 : 4.2;
    this.camera.updateProjectionMatrix();
  }

  /* q: 0..1 through the books section */
  setProgress(q) {
    const N = this.books ? this.books.length : BOOKS.length;
    const raw = q * N - 0.5;                       // −0.5 … N−0.5
    const i = Math.floor(raw), fr = raw - i;
    this.target = i + smooth(0.18, 0.82, fr);      // each book holds in front for a while
    // a book only stays open while it is the one in front and holding still
    if (this.books) this.books.forEach((b, k) => { if (Math.abs(this.target - k) > 0.12) b.want = 0; });
  }

  front() { return Math.round(this.f); }

  // index of the book under the pointer (only the one in front counts), or −1
  hit(e) {
    if (!this.books) return -1;
    const i = this.front();
    const b = this.books[i];
    if (!b || !b.holder.visible || Math.abs(this.f - i) > 0.15) return -1;
    const r = this.canvas.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(p, this.camera);
    return this.ray.intersectObject(b.holder, true).length ? i : -1;
  }

  toggle(i = this.front()) {
    const b = this.books && this.books[i];
    if (!b || Math.abs(this.f - i) > 0.15) return false;
    b.want = b.want ? 0 : 1;
    if (this.onToggle) this.onToggle(i, !!b.want);
    return true;
  }

  render() {
    if (!this.ready || !this.active) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.f += (this.target - this.f) * (1 - Math.exp(-dt * (this.reduced ? 30 : 6)));
    const time = this.clock.elapsedTime;
    const baseX = this.narrow ? 0 : 0.55, baseY = this.narrow ? 0.22 : 0;
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    this.books.forEach((b, i) => {
      const d = this.f - i;                        // <0 coming from below, >0 leaving upwards
      b.holder.visible = Math.abs(d) < 1.35;
      if (!b.holder.visible) return;
      if (Math.abs(d) > 0.3 && b.want) { b.want = 0; if (this.onToggle) this.onToggle(i, false); }   // moving on closes it
      // opening: the cover swings over on its hinge, a few leaves riffle after it
      b.open += (b.want - b.open) * (1 - Math.exp(-dt * (this.reduced ? 30 : 2.6)));
      if (Math.abs(b.want - b.open) < 0.001) b.open = b.want;
      const o = ease(clamp(b.open, 0, 1));
      b.hinge.rotation.y = -Math.PI * o;
      b.spine.scale.z = 1 - 0.5 * o;                // the spine folds under, out of the gutter
      b.spine.position.z = -b.D / 4 * o;
      b.leaves.forEach((lf, k) => {
        const t = clamp((b.open - 0.08 - k * 0.08) / 0.7, 0, 1);   // every leaf lands before the book is fully open
        lf.visible = t > 0 && t < 1;
        lf.rotation.y = -Math.PI * ease(t);
        lf.position.z = (0.002 + k * 0.001) * (1 - 2 * ease(t));   // ends under the left page, not over it
      });
      // closed: tilted like a disc; open: the spread turns to face you, centred
      const cx = baseX + d * 0.35, cy = baseY + d * 2.9, cz = -Math.abs(d) * 0.6;
      const sc = this.narrow ? 0.68 : 0.8;
      const ox = (this.narrow ? 0 : 0.62) + b.W / 2 * sc, oy = this.narrow ? 0.32 : 0.06;
      b.holder.position.set(cx + (ox - cx) * o, cy + (oy - cy) * o, cz + (0.1 - cz) * o);
      b.holder.rotation.set((0.16 - d * 0.4) * (1 - o) - 0.26 * o, (-0.62 - d * 1.8) * (1 - o), (-0.09 + d * 0.26) * (1 - o));
      b.holder.scale.setScalar(1 - (1 - sc) * o);
      // a breath and a lean toward the pointer when it is the book in front
      const front = (1 - smooth(0.0, 0.6, Math.abs(d))) * (1 - o * 0.7);
      b.g.rotation.y = (this.reduced ? 0 : Math.sin(time * 0.6 + i) * 0.04 * (1 - o)) + this.pointer.x * 0.22 * front;
      b.g.rotation.x = this.pointer.y * 0.1 * front;
      b.g.position.y = this.reduced ? 0 : Math.sin(time * 0.8 + i * 2) * 0.02;
    });
    this.renderer.render(this.scene, this.camera);
  }
}
