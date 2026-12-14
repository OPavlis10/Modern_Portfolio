const root = document.documentElement;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const clamp = (v) => Math.min(1, Math.max(0, v));
const easeOut = (v) => 1 - Math.pow(1 - v, 3);
const motion = root.classList.contains("hm-motion");

/* ---------- split text into words without breaking nested elements ---------- */
function splitWords(el, wrap) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  let i = 0;
  for (const n of nodes) {
    if (!n.textContent.trim()) continue;
    const frag = document.createDocumentFragment();
    for (const part of n.textContent.split(/(\s+)/)) {
      if (part) frag.append(/\s/.test(part) ? document.createTextNode(part) : wrap(part, i++));
    }
    n.replaceWith(frag);
  }
}

/* headings revealed word by word */
$$(".spl").forEach((h) =>
  splitWords(h, (word, i) => {
    const sw = document.createElement("span");
    sw.className = "sw";
    const s = document.createElement("span");
    s.textContent = word;
    sw.style.setProperty("--i", i);
    sw.append(s);
    return sw;
  })
);

/* statement lit word by word while scrolling */
const statement = $("#statement");
splitWords(statement, (word) => {
  const s = document.createElement("span");
  s.className = "w";
  s.textContent = word;
  return s;
});
const words = $$(".w", statement);
if (!motion) words.forEach((w) => w.classList.add("is-on"));

/* ---------- reveal on entering the view (once, 80 ms cascade) ---------- */
if (motion) {
  const io = new IntersectionObserver(
    (entries) => {
      let order = 0;
      entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => (a.target.compareDocumentPosition(b.target) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .forEach((e) => {
          e.target.style.setProperty("--d", `${order++ * 80}ms`);
          e.target.classList.add("is-in");
          io.unobserve(e.target);
        });
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.08 }
  );
  $$(".rv, .spl").forEach((t) => io.observe(t));
}

/* ---------- one rAF tick for every scroll effect ---------- */
const hdr = $("#hdr");
const hero = $("#hero");
const heroMedia = $(".hero-media", hero);
const heroContent = $(".hero-content", hero);
const dim = $(".hm-dim", hero);
const slides = $("#slides");
const slideImgs = slides ? $$("img", slides) : [];
const footer = $("#ftr");
const wordmark = $("#wordmark");

let queued = false;
const requestTick = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    tick();
  });
};
addEventListener("scroll", requestTick, { passive: true });
addEventListener("resize", requestTick, { passive: true });
addEventListener("load", requestTick);

function tick() {
  const y = scrollY;
  const vh = innerHeight;
  const h = hero.offsetHeight;

  hdr.classList.toggle("solid", y > h - 70);

  if (motion) {
    if (y < h * 1.5) {
      const p = clamp(y / h);
      heroMedia.style.transform = `translate3d(0, ${(-y * 0.06).toFixed(1)}px, 0) scale(${(1 + p * 0.14).toFixed(4)})`;
      if (y <= 0) {
        heroContent.style.removeProperty("transform");
        heroContent.style.removeProperty("opacity");
      } else {
        heroContent.style.transform = `translateY(${(-y * 0.35).toFixed(1)}px)`;
        heroContent.style.opacity = (1 - clamp(p * 1.4)).toFixed(3);
      }
      dim.style.opacity = (p * 0.85).toFixed(3);
    }
    hero.style.visibility = y > h * 1.5 ? "hidden" : "";

    const r = statement.getBoundingClientRect();
    const prog = (vh * 0.88 - r.top) / (r.height + vh * 0.3);
    words.forEach((w, i) => w.classList.toggle("is-on", prog > i / words.length));

    const pr = slides ? slides.getBoundingClientRect() : { top: 1e9, bottom: 0 };
    if (pr.top < vh && pr.bottom > 0) {
      const t = `translate3d(0, ${((pr.top + pr.height / 2 - vh / 2) * -0.06).toFixed(1)}px, 0) scale(1.08)`;
      slideImgs.forEach((img) => (img.style.transform = t));
    }

    const dist = Math.min(vh * 0.55, footer.offsetHeight * 0.6);
    const f = easeOut(clamp((vh - footer.getBoundingClientRect().top) / dist));
    wordmark.style.clipPath = `inset(${((1 - f) * 100).toFixed(2)}% 0 0 0)`;
    wordmark.style.transform = `translate3d(0, ${((1 - f) * 40).toFixed(1)}px, 0)`;
  }
}
tick();

/* ---------- about photo: crossfade every 3 s while visible ---------- */
let slideIdx = 0;
let slideTimer = null;
let slidesVisible = false;
slideImgs.forEach((img, i) => img.setAttribute("aria-hidden", i === 0 ? "false" : "true"));
function stepSlides() {
  slideImgs[slideIdx].classList.remove("on");
  slideImgs[slideIdx].setAttribute("aria-hidden", "true");
  slideIdx = (slideIdx + 1) % slideImgs.length;
  slideImgs[slideIdx].classList.add("on");
  slideImgs[slideIdx].setAttribute("aria-hidden", "false");
}
function syncSlides() {
  const run = motion && slidesVisible && !document.hidden;
  if (run && !slideTimer) slideTimer = setInterval(stepSlides, 3000);
  if (!run && slideTimer) { clearInterval(slideTimer); slideTimer = null; }
}
if (slides) new IntersectionObserver((es) => { slidesVisible = es[0].isIntersecting; syncSlides(); }).observe(slides);
document.addEventListener("visibilitychange", syncSlides);

/* ---------- active nav + mobile menu ---------- */
const navLinks = $$("#nav a");
/* the EN/CZ switch keeps you in the section you are reading */
const langLink = $(".lang a");
const langBase = langLink ? langLink.getAttribute("href").split("#")[0] : "";
const spy = new IntersectionObserver(
  (es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    navLinks.forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + e.target.id));
    if (langLink) langLink.setAttribute("href", langBase + "#" + e.target.id);
  }),
  { rootMargin: "-45% 0px -50% 0px" }
);
["about", "work", "lately", "training", "life", "toolkit", "contact"].forEach((id) => spy.observe(document.getElementById(id)));

/* ---------- local time in Prague ---------- */
const clock = document.getElementById("clock");
if (clock) {
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" });
  const setTime = () => { clock.textContent = fmt.format(new Date()); };
  setTime();
  setInterval(setTime, 15000);
}

/* ---------- count the numbers up once they are in view ---------- */
const counters = [...document.querySelectorAll("[data-count]")];
if (motion && counters.length) {
  const run = (el) => {
    const to = +el.dataset.count, t0 = performance.now(), dur = 1400;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      el.textContent = Math.round(to * easeOut(k));
      if (k < 1) requestAnimationFrame(step);
    };
    el.textContent = "0";
    requestAnimationFrame(step);
  };
  const cio = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { run(e.target); cio.unobserve(e.target); }
  }), { threshold: 0.6 });
  counters.forEach((c) => cio.observe(c));
}

/* ---------- round two of scroll motion ---------- */
if (motion) {
  /* section rules draw in; codes like (02), P-01, B-03 decode like a terminal */
  const GLYPHS = "!<>-_/[]{}=+*^?#01";
  const scramble = (el) => {
    const final = el.firstChild && el.firstChild.nodeType === 3 ? el.firstChild : null;
    if (!final) return;
    const text = final.textContent;
    const t0 = performance.now(), dur = 650;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const shown = Math.floor(text.length * k);
      final.textContent = text.slice(0, shown) + text.slice(shown).replace(/[^\s()·.,-]/g, () => GLYPHS[(Math.random() * GLYPHS.length) | 0]);
      if (k < 1) requestAnimationFrame(step); else final.textContent = text;
    };
    requestAnimationFrame(step);
  };
  const codes = $$(".sec-n, .code, .case-n");
  const dio = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    if (e.target.classList.contains("sec-head")) e.target.classList.add("drawn");
    else setTimeout(() => scramble(e.target), 120);
    dio.unobserve(e.target);
  }), { rootMargin: "0px 0px -10% 0px" });
  $$(".sec-head").forEach((h) => dio.observe(h));
  codes.forEach((c) => dio.observe(c));

  /* toolkit lists: items follow their column in a short cascade */
  $$(".kit > div").forEach((col) => $$("li", col).forEach((li, i) => li.style.setProperty("--li", i)));

  /* the marquee speeds up with the scroll and runs the way you scroll */
  const track = $(".mq-track");
  const mq = track && track.getAnimations ? track.getAnimations()[0] : null;
  if (mq) {
    let lastY = scrollY, rate = 1, dir = 1, visible = false, raf = 0;
    const loop = () => {
      const dy = scrollY - lastY;
      lastY = scrollY;
      if (dy) dir = dy > 0 ? 1 : -1;
      rate += (dir * (1 + Math.min(6, Math.abs(dy) * 0.12)) - rate) * 0.08;
      if (Math.abs(rate - mq.playbackRate) > 0.01) mq.playbackRate = rate;
      raf = visible ? requestAnimationFrame(loop) : 0;
    };
    new IntersectionObserver((es) => {
      visible = es[0].isIntersecting;
      if (visible && !raf) { lastY = scrollY; raf = requestAnimationFrame(loop); }
    }).observe(track);
  }
}

const burger = $("#burger");
const nav = $("#nav");
burger.addEventListener("click", () => {
  const open = burger.getAttribute("aria-expanded") !== "true";
  burger.setAttribute("aria-expanded", open);
  nav.classList.toggle("open", open);
  if (open) hdr.classList.add("solid"); else tick();
});
navLinks.forEach((a) => a.addEventListener("click", () => {
  burger.setAttribute("aria-expanded", "false");
  nav.classList.remove("open");
}));

/* ---------- Stay Up screenshots ---------- */
const CS = document.documentElement.lang === "cs";
const SHOTS = [
  ["shot-sys", "System: CPU, memory, GPU, disk and network at a glance", "Systém: procesor, paměť, grafika, disk a síť na jeden pohled"],
  ["shot-sleep", "Sleep switches: keep awake, even with the lid closed", "Přepínače spánku: Mac zůstane vzhůru i se zavřeným víkem"],
  ["shot-ai", "AI watch: awake only while Claude is working", "Hlídání AI: vzhůru jen dokud Claude pracuje"],
  ["shot-power", "Power: estimated watts and who is eating the battery", "Spotřeba: odhad ve wattech a kdo nejvíc bere baterii"],
  ["shot-helper", "Root helper: puts your settings back afterwards", "Root helper: po skončení vrátí nastavení zpátky"],
  ["shot-menubar", "The live CPU readout in the menu bar", "Živé vytížení procesoru v liště"],
].map(([f, en, cs]) => [new URL(`assets/stayup/${f}.webp`, import.meta.url).href, CS ? cs : en]);
const lb = $("#lb");
const lbImg = $("img", lb);
const lbCap = $("figcaption", lb);
const lbN = $(".lb-n", lb);
let idx = 0;
function show(i) {
  idx = (i + SHOTS.length) % SHOTS.length;
  lbImg.src = SHOTS[idx][0];
  lbImg.alt = SHOTS[idx][1];
  lbCap.textContent = SHOTS[idx][1] + (CS ? " · skutečná aplikace" : " · from the real app, UI in Czech");
  lbN.textContent = `${String(idx + 1).padStart(2, "0")} / ${String(SHOTS.length).padStart(2, "0")}`;
}
$$("[data-shots]").forEach((b) => b.addEventListener("click", () => { show(0); lb.showModal(); }));
$(".lb-x").addEventListener("click", () => lb.close());
$(".lb-prev").addEventListener("click", () => show(idx - 1));
$(".lb-next").addEventListener("click", () => show(idx + 1));
lb.addEventListener("click", (e) => { if (e.target === lb) lb.close(); });
lb.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft") show(idx - 1);
  if (e.key === "ArrowRight") show(idx + 1);
});

/* ---------- smooth (inertial) mouse wheel, fine pointers only ---------- */
if (motion && matchMedia("(hover: hover) and (pointer: fine)").matches) {
  const se = document.scrollingElement || root;
  let target = se.scrollTop, current = target, running = false;
  const nestedCanScroll = (el, dy) => {
    for (; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight) {
        if (dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
      }
    }
    return false;
  };
  const loop = () => {
    current += (target - current) * 0.1;
    if (Math.abs(target - current) < 0.4) current = target;
    se.scrollTop = current;
    if (current !== target) requestAnimationFrame(loop);
    else { running = false; root.style.removeProperty("scroll-behavior"); }
  };
  const stop = () => { if (running) { target = current = se.scrollTop; } };
  addEventListener("wheel", (e) => {
    if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || $("dialog[open]") || nestedCanScroll(e.target, e.deltaY)) return;
    e.preventDefault();
    if (!running) target = current = se.scrollTop;
    const unit = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1;
    target = Math.min(Math.max(target + e.deltaY * unit, 0), se.scrollHeight - innerHeight);
    if (!running) { running = true; root.style.scrollBehavior = "auto"; requestAnimationFrame(loop); }
  }, { passive: false });
  ["mousedown", "keydown", "touchstart"].forEach((t) => addEventListener(t, stop, { passive: true }));
}

/* in-page links: jump smoothly through the same loop-free native scroll */
$$('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => {
  const id = a.getAttribute("href").slice(1);
  const el = id === "top" ? document.body : document.getElementById(id);
  if (!el) return;
  e.preventDefault();
  const top = id === "top" ? 0 : el.getBoundingClientRect().top + scrollY - 63;
  scrollTo({ top, behavior: motion ? "smooth" : "auto" });
}));


/* ---------- intro: played once per visit ---------- */
if (root.classList.contains("hm-intro")) {
  try { sessionStorage.setItem("op-intro", "1"); } catch (e) {}
  setTimeout(() => { $(".intro")?.remove(); }, 1900);
}

/* ---------- colours follow the sun over Prague ---------- */
function sunAltitude(now = new Date()) {
  const r = Math.PI / 180;
  const D = (now - Date.UTC(now.getUTCFullYear(), 0, 0)) / 864e5;
  const B = (2 * Math.PI * (D - 81)) / 364;
  const decl = 23.44 * Math.sin((2 * Math.PI * (284 + D)) / 365) * r;
  const lat = 50.08 * r;
  const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B);
  const ha = (now.getUTCHours() + now.getUTCMinutes() / 60 + 14.42 / 15 + eot / 60 - 12) * 15 * r;
  return Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha)) / r;
}
const todOf = (alt) => (alt > 6 ? "day" : alt > -6 ? "dusk" : "night");
const TOD_NAME = CS ? { day: "den", dusk: "soumrak", night: "noc" } : { day: "day", dusk: "dusk", night: "night" };
const getOverride = () => { try { return localStorage.getItem("op-theme") || "auto"; } catch (e) { return "auto"; } };
const sunEl = $("#sun span");
function applyTod(animate) {
  const alt = sunAltitude();
  const mode = getOverride();
  const tod = mode === "auto" ? todOf(alt) : mode;
  if (root.dataset.tod !== tod) {
    if (animate) { root.classList.add("tod-anim"); setTimeout(() => root.classList.remove("tod-anim"), 1800); }
    root.dataset.tod = tod;
    $('meta[name="theme-color"]')?.setAttribute("content", "#0f0f0f");
  }
  if (sunEl) {
    const deg = `${alt < 0 ? "−" : ""}${Math.abs(Math.round(alt))}°`;
    sunEl.textContent = mode === "auto"
      ? (CS ? `Barvy podle slunce nad Prahou · ${TOD_NAME[tod]}, slunce ${deg}` : `Colours follow the sun over Prague · ${TOD_NAME[tod]}, sun ${deg}`)
      : (CS ? `Barvy: ${TOD_NAME[tod]} (ručně, „theme auto“ vrátí slunce)` : `Colours: ${TOD_NAME[tod]} (set by hand, “theme auto” brings the sun back)`);
  }
  return { alt, tod, mode };
}
applyTod(false);
setInterval(() => applyTod(true), 60000);

/* ---------- terminal: press / ---------- */
const term = $("#term");
const tOut = $("#term-out");
const tIn = $("#term-cmd");
const PS = "ondrej@pavlis:~$";
const L = (en, cs) => (CS ? cs : en);
const SECTIONS = ["about", "work", "lately", "training", "life", "toolkit", "contact"];
const PROJECTS = {
  stayup: ["Stay Up", L("menu bar app that keeps a Mac awake while AI works, then lets it sleep", "aplikace v liště, drží Mac vzhůru, dokud pracuje AI, pak ho nechá spát"), "https://github.com/OPavlis10/StayUp"],
  autaci: ["autaci", L("web studio for local businesses, with Radek and Karel", "webové studio pro místní firmy, s Radkem a Karlem"), "https://autaci.vercel.app"],
  phishalyzer: ["phishalyzer", L("one .eml in, a verdict out, fully offline", "dovnitř .eml, ven verdikt, úplně offline"), "https://github.com/OPavlis10/Phishing-email-analyzer-"],
  asm: ["Attack Surface Mapper", L("passive recon, subdomains drawn as a risk map", "pasivní průzkum, subdomény jako mapa rizik"), "https://opavlis10.github.io/SUBDOMAIN-AND-ATTACK-MAPPER/subdomain-mapper/sample/report.html"],
  lecturenotes: ["LectureNotes", L("lecture in, Markdown notes out, transcribed on the Mac", "přednáška dovnitř, poznámky v Markdownu ven, přepis na Macu"), "https://github.com/OPavlis10/LectureNotes"],
  github: ["GitHub", "", "https://github.com/OPavlis10"],
  linkedin: ["LinkedIn", "", "https://www.linkedin.com/in/ond%C5%99ej-pavlis-871365442"],
};
const FILES = {
  "projects.txt": () => Object.entries(PROJECTS).filter(([, p]) => p[1]).map(([k, p]) => `<span class="k">${k.padEnd(13)}</span>${p[0]} · ${p[1]}`).join("\n") + "\n" + L("open <name> opens one, e.g. open stayup", "open <název> ho otevře, třeba open stayup"),
  "training.log": () => L(
    "T-01 run     trail running on gravel forest paths\nT-02 lift    strength work in the gym, often with a friend\nT-03 hybrid  both in one week\n\n“Be uncommon amongst uncommon people.” David Goggins",
    "T-01 běh     trailový běh po šotolinových lesních cestách\nT-02 síla    posilovna, často s kamarádem\nT-03 hybrid  obojí v jednom týdnu\n\n„Buď výjimečný i mezi výjimečnými.“ David Goggins"),
  "books.txt": () => "The Diary of a CEO · Steven Bartlett\nAtomic Habits · James Clear\nThe Psychology of Money · Morgan Housel\nCan't Hurt Me · David Goggins\nNever Finished · David Goggins",
  "principles.md": () => L(
    "1 build small\n2 break things on purpose\n3 keep notes\n4 ship it myself\n5 local first\n6 train hybrid",
    "1 stavět malé\n2 rozbíjet schválně\n3 psát si poznámky\n4 dotáhnout to sám\n5 hlavně lokálně\n6 trénovat hybridně"),
  ".notes": () => L(
    "note to self:\n- moved the old vault off the main page. robots.txt keeps the crawlers out of it.\n- the key in there is wrapped twice: base64 outside, the old Caesar trick (13) inside.\n- tools on this box: base64 -d <text>, rot13 <text>, submit <flag>",
    "poznámka pro mě:\n- starý trezor jsem přesunul pryč z hlavní stránky. robots.txt k němu nepustí crawlery.\n- klíč v něm je zabalený dvakrát: venku base64, uvnitř starý Caesarův trik (13).\n- nástroje tady: base64 -d <text>, rot13 <text>, submit <vlajka>"),
};
const FLAG_SHA = "3974087878041e9355fdeaf24f57647f656b4b9a1fea25ebd02cc98176572bdb";
const rot13 = (t) => t.replace(/[a-z]/gi, (c) => String.fromCharCode((c <= "Z" ? 65 : 97) + ((c.toLowerCase().charCodeAt(0) - 97 + 13) % 26)));
async function sha256(t) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
function print(html, cls = "") {
  const p = document.createElement("p");
  if (cls) p.className = cls;
  p.innerHTML = html;
  tOut.append(p);
  tOut.scrollTop = tOut.scrollHeight;
  return p;
}
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${esc(text || url)}</a>`;
function go(id) {
  term.close();
  const el = id === "top" ? document.body : document.getElementById(id);
  el.scrollIntoView({ behavior: motion ? "smooth" : "auto" });
}
const CMDS = {
  help: () => print(L(
    `<span class="k">whoami</span>          who is this
<span class="k">ls</span>              what is here
<span class="k">cat</span> <i>file</i>        read a file (projects.txt, training.log, books.txt, principles.md)
<span class="k">cd</span> <i>section</i>      jump to a section (${SECTIONS.join(", ")})
<span class="k">open</span> <i>name</i>       open a project, github or linkedin
<span class="k">stack</span>           what I build with
<span class="k">sun</span>             where the sun is over Prague right now
<span class="k">theme</span> <i>mode</i>      day, dusk, night or auto (follows the sun)
<span class="k">lang</span> en|cs      switch language
<span class="k">mail</span>            write me an e-mail
<span class="k">cv</span>              my CV, also as a PDF
<span class="k">phish</span>           check an e-mail for phishing
<span class="k">ctf</span>             there's a flag hidden on this site
<span class="k">clear</span>, <span class="k">exit</span>     ↑ ↓ history, Tab completes`,
    `<span class="k">whoami</span>          kdo to je
<span class="k">ls</span>              co tu je
<span class="k">cat</span> <i>soubor</i>      přečíst soubor (projects.txt, training.log, books.txt, principles.md)
<span class="k">cd</span> <i>sekce</i>        skok na sekci (${SECTIONS.join(", ")})
<span class="k">open</span> <i>název</i>      otevřít projekt, github nebo linkedin
<span class="k">stack</span>           s čím stavím
<span class="k">sun</span>             kde je teď slunce nad Prahou
<span class="k">theme</span> <i>režim</i>     day, dusk, night nebo auto (podle slunce)
<span class="k">lang</span> en|cs      přepnout jazyk
<span class="k">mail</span>            napsat mi e-mail
<span class="k">cv</span>              můj životopis, i jako PDF
<span class="k">phish</span>           zkontrolovat e-mail na phishing
<span class="k">ctf</span>             na webu je schovaná vlajka
<span class="k">clear</span>, <span class="k">exit</span>     ↑ ↓ historie, Tab doplní`)),
  whoami: () => print(L(
    "Ondřej Pavlis. Student at SSPŠ Smíchov in Prague, from Černošice.\nBuilds Mac apps, security tools and websites, and ships them end to end.\nTrains hybrid: trails and the barbell.",
    "Ondřej Pavlis. Student SSPŠ Smíchov v Praze, z Černošic.\nStaví aplikace pro Mac, bezpečnostní nástroje a weby a dotahuje je do konce.\nTrénuje hybridně: les a činky.")),
  ls: (a) => {
    const all = /^-\w*a/.test(a);
    print((all ? ['<span class="k">./</span>', '<span class="k">../</span>', '<span class="k">.vault/</span>'] : []).concat(SECTIONS.map((s) => `<span class="k">${s}/</span>`)).join("  ") + "\n" + Object.keys(FILES).filter((f) => all || f[0] !== ".").join("  "));
  },
  cat: (a) => {
    if (!a) return print(L("cat: which file? try ls", "cat: jaký soubor? zkus ls"), "e");
    const f = FILES[a];
    f ? print(esc(f()).replace(/&lt;span class="k"&gt;(.*?)&lt;\/span&gt;/g, '<span class="k">$1</span>')) : print(`cat: ${esc(a)}: ${L("no such file", "soubor neexistuje")}`, "e");
  },
  cd: (a) => {
    if (!a || a === "~" || a === "/" || a === "..") return go("top");
    if (/^\.?vault\/?$/.test(a)) return print(L("cd: .vault: permission denied. It isn't on this page any more. Read the notes.", "cd: .vault: přístup odepřen. Na téhle stránce už není. Přečti si poznámky."), "e");
    const id = a.replace(/\/$/, "");
    SECTIONS.includes(id) ? go(id) : print(`cd: ${esc(a)}: ${L("no such section", "taková sekce není")}`, "e");
  },
  open: (a) => {
    const p = PROJECTS[a];
    if (!p) return print(L(`open: try ${Object.keys(PROJECTS).join(", ")}`, `open: zkus ${Object.keys(PROJECTS).join(", ")}`), "e");
    window.open(p[2], "_blank", "noopener");
    print(`${L("opening", "otevírám")} ${link(p[2], p[0])}`, "d");
  },
  stack: () => print(L(
    "languages   Swift · Python · TypeScript · HTML/CSS\nframeworks  SwiftUI · Next.js · React · Astro · Vite · three.js · D3.js\nsecurity    phishing analysis · passive recon · port scanning · CTF labs\nai          Claude Code · Claude API · MCP servers · WhisperKit",
    "jazyky      Swift · Python · TypeScript · HTML/CSS\nframeworky  SwiftUI · Next.js · React · Astro · Vite · three.js · D3.js\nbezpečnost  analýza phishingu · pasivní průzkum · skenování portů · CTF\nai          Claude Code · Claude API · MCP servery · WhisperKit")),
  sun: () => {
    const { alt, tod } = applyTod(false);
    const t = new Intl.DateTimeFormat(CS ? "cs-CZ" : "en-GB", { timeZone: "Europe/Prague", hour: "2-digit", minute: "2-digit" }).format(new Date());
    print(L(
      `Prague ${t}. The sun is ${Math.abs(alt).toFixed(1)}° ${alt >= 0 ? "above" : "below"} the horizon, so the site is in ${TOD_NAME[todOf(alt)]} colours.\nabove 6° day · 6° to −6° dusk · below −6° night`,
      `Praha ${t}. Slunce je ${Math.abs(alt).toFixed(1)}° ${alt >= 0 ? "nad" : "pod"} obzorem, web má proto barvy: ${TOD_NAME[todOf(alt)]}.\nnad 6° den · 6° až −6° soumrak · pod −6° noc`));
    if (getOverride() !== "auto") print(L(`(now set by hand to ${tod}; theme auto brings the sun back)`, `(teď ručně ${TOD_NAME[tod]}; theme auto vrátí slunce)`), "d");
  },
  theme: (a) => {
    if (!["day", "dusk", "night", "auto"].includes(a)) return print(L("theme: day, dusk, night or auto", "theme: day, dusk, night nebo auto"), "e");
    try { a === "auto" ? localStorage.removeItem("op-theme") : localStorage.setItem("op-theme", a); } catch (e) {}
    const { tod } = applyTod(true);
    print(a === "auto" ? L(`following the sun again: ${tod}`, `zase podle slunce: ${TOD_NAME[tod]}`) : L(`colours set to ${tod}`, `barvy nastavené na ${TOD_NAME[tod]}`), "d");
  },
  lang: (a) => {
    if (a !== "en" && a !== "cs" && a !== "cz") return print("lang: en | cs", "e");
    const toCs = a !== "en";
    if (toCs === CS) return print(L("already in English", "už jsi v češtině"), "d");
    location.href = langLink.getAttribute("href");
  },
  mail: () => { print(`${link("mailto:ondrej@pavlis.net", "ondrej@pavlis.net")}`); location.href = "mailto:ondrej@pavlis.net"; },
  contact: () => print(`${link("mailto:ondrej@pavlis.net", "ondrej@pavlis.net")} · ${link(PROJECTS.github[2], "GitHub")} · ${link(PROJECTS.linkedin[2], "LinkedIn")}`),
  date: () => print(new Intl.DateTimeFormat(CS ? "cs-CZ" : "en-GB", { timeZone: "Europe/Prague", dateStyle: "full", timeStyle: "short" }).format(new Date()) + " · Europe/Prague"),
  history: () => print(hist.map((c, i) => `${String(i + 1).padStart(3)}  ${esc(c)}`).join("\n") || "—"),
  echo: (a, raw) => print(esc(raw)),
  pwd: () => print("/home/ondrej"),
  ping: () => print("pong · 0.0 ms (" + L("it's running in your browser", "běží ve tvém prohlížeči") + ")"),
  sudo: (a, raw) => print(/hire/.test(raw)
    ? L(`Permission granted. Next step: ${link("mailto:ondrej@pavlis.net", "ondrej@pavlis.net")}`, `Oprávnění uděleno. Další krok: ${link("mailto:ondrej@pavlis.net", "ondrej@pavlis.net")}`)
    : L("you are not in the sudoers file. This incident will be reported. (try sudo hire ondrej)", "nejsi v souboru sudoers. Tento incident bude nahlášen. (zkus sudo hire ondrej)"), /hire/.test(raw) ? "" : "e"),
  rm: () => print(L("Nice try. I break things on purpose, but not this one.", "Pěkný pokus. Věci rozbíjím schválně, ale tuhle ne."), "e"),
  cv: () => { const u = "cv/"; print(`${L("opening", "otevírám")} ${link(u, L("my CV", "můj životopis"))} · ${link(CS ? "../cv/Ondrej-Pavlis-zivotopis.pdf" : "cv/Ondrej-Pavlis-CV.pdf", "PDF")}`, "d"); window.open(u, "_blank", "noopener"); },
  phish: () => { const u = CS ? "../phish/?lang=cs" : "phish/"; print(`${L("opening", "otevírám")} ${link(u, L("the phishing check", "kontrolu phishingu"))}`, "d"); window.open(u, "_blank", "noopener"); },
  ctf: () => print(L(
    "There's a flag hidden on this site. It looks like OP{...}.\nStart here: some files on this box are hidden. Real terminals have a flag for that.\nFound it? submit OP{...}",
    "Na webu je schovaná vlajka. Vypadá jako OP{...}.\nZačni tady: některé soubory jsou skryté. Opravdové terminály na to mají přepínač.\nMáš ji? submit OP{...}")),
  base64: (a, raw) => {
    const m = raw.match(/^(-d|--decode|-D)\s+(\S+)/);
    try {
      if (m) { const bin = atob(m[2]); return print(esc(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))); }
      if (raw.trim()) return print(esc(btoa(String.fromCharCode(...new TextEncoder().encode(raw.trim())))));
      print(L("usage: base64 <text> · base64 -d <text>", "použití: base64 <text> · base64 -d <text>"), "e");
    } catch (e) { print(L("base64: invalid input", "base64: neplatný vstup"), "e"); }
  },
  rot13: (a, raw) => raw.trim() ? print(esc(rot13(raw.trim()))) : print(L("usage: rot13 <text>", "použití: rot13 <text>"), "e"),
  submit: async (a, raw) => {
    const f = raw.trim();
    if (!f) return print(L("usage: submit OP{...}", "použití: submit OP{...}"), "e");
    if ((await sha256(f)) !== FLAG_SHA) return print(L("submit: not the flag. Keep digging.", "submit: tohle vlajka není. Kopej dál."), "e");
    try { localStorage.setItem("op-ctf", "1"); } catch (e) {}
    print(L(
      `<span class="k">FLAG ACCEPTED.</span>\nYou read the notes, checked robots.txt and unwrapped two layers. That's recon.\nTell me how you got here: ${link("mailto:ondrej@pavlis.net?subject=I%20found%20the%20flag", "ondrej@pavlis.net")}`,
      `<span class="k">VLAJKA PŘIJATA.</span>\nPřečetl sis poznámky, prošel robots.txt a rozbalil dvě vrstvy. To je průzkum.\nNapiš mi, jak ses sem dostal: ${link("mailto:ondrej@pavlis.net?subject=Na%C5%A1el%20jsem%20vlajku", "ondrej@pavlis.net")}`));
    window.opCount && window.opCount("ctf-solved");
    document.documentElement.classList.add("pwned");
    setTimeout(() => document.documentElement.classList.remove("pwned"), 1400);
  },
  clear: () => { tOut.textContent = ""; },
  exit: () => term.close(),
};
CMDS.dir = CMDS.ls; CMDS.man = CMDS.help; CMDS["?"] = CMDS.help; CMDS.quit = CMDS.exit; CMDS.time = CMDS.date;
const hist = [];
let hIdx = 0;
function run(line) {
  const raw = line.trim();
  print(esc(raw), "c").dataset.ps = PS;
  if (!raw) return;
  hist.push(raw); hIdx = hist.length;
  const [cmd, ...rest] = raw.split(/\s+/);
  const c = CMDS[cmd.toLowerCase()];
  c ? c((rest[0] || "").toLowerCase(), rest.join(" ")) : print(`${esc(cmd)}: ${L("command not found. Type help.", "příkaz nenalezen. Napiš help.")}`, "e");
}
let opened = false;
function openTerm() {
  if (!term.open) {
    term.showModal();
    if (!opened) { opened = true; window.opCount && window.opCount("terminal"); }
    if (!tOut.childElementCount) {
      print(L("Welcome. This is a small shell that lives on this page.", "Vítej. Tohle je malý terminál, který žije na téhle stránce."), "d");
      print(L('Type <span class="k">help</span>, or try <span class="k">whoami</span>, <span class="k">cat projects.txt</span>, <span class="k">sun</span>.', 'Napiš <span class="k">help</span>, nebo zkus <span class="k">whoami</span>, <span class="k">cat projects.txt</span>, <span class="k">sun</span>.'), "d");
    }
  }
  tIn.focus();
}
$("#term-btn").addEventListener("click", openTerm);
$(".term-x").addEventListener("click", () => term.close());
term.addEventListener("click", (e) => { if (e.target === term) term.close(); });
$("#term-form").addEventListener("submit", (e) => { e.preventDefault(); run(tIn.value); tIn.value = ""; cyc = null; hint(); });
/* completion like a real shell: grey hint, Tab completes, Tab again cycles */
const tField = document.createElement("span");
tField.className = "term-field";
tIn.before(tField); tField.append(tIn);
const ghost = document.createElement("span");
ghost.className = "term-ghost"; ghost.setAttribute("aria-hidden", "true");
tField.append(ghost);
const ALIASES = new Set(["dir", "man", "?", "quit", "time"]);
function candidates(value) {
  const parts = value.replace(/^\s+/, "").split(" ");
  const head = parts[0].toLowerCase();
  const pool = parts.length === 1 ? Object.keys(CMDS).filter((k) => !ALIASES.has(k))
    : parts.length > 2 ? []
    : head === "cat" ? Object.keys(FILES) : head === "cd" ? SECTIONS : head === "open" ? Object.keys(PROJECTS)
    : head === "theme" ? ["day", "dusk", "night", "auto"] : head === "lang" ? ["en", "cs"] : [];
  const last = parts[parts.length - 1];
  const lo = last.toLowerCase();
  return { parts, last, hits: last ? pool.filter((x) => x.toLowerCase().startsWith(lo)) : [] };
}
const lcp = (a) => a.reduce((p, w) => { let i = 0; while (i < p.length && p[i].toLowerCase() === w[i]?.toLowerCase()) i++; return p.slice(0, i); });
function setLast(parts, word, done) {
  parts[parts.length - 1] = word;
  tIn.value = parts.join(" ") + (done ? " " : "");
}
function hint() {
  const v = tIn.value;
  const { last, hits } = candidates(v);
  const rest = hits.length && tIn.selectionStart === v.length ? hits[0].slice(last.length) : "";
  ghost.innerHTML = rest ? `<i>${esc(v)}</i><b>${esc(rest)}</b>` : "";
  ghost.dataset.full = rest ? v + rest : "";
}
function acceptHint() {
  if (!ghost.dataset.full) return false;
  const { parts, hits } = candidates(tIn.value);
  setLast(parts, hits[0], hits.length === 1);
  hint();
  return true;
}
let cyc = null; // {list, i, base} while Tab is pressed repeatedly
tIn.addEventListener("input", () => { cyc = null; hint(); });
tIn.addEventListener("keyup", (e) => { if (/^(Arrow|Home|End)/.test(e.key)) hint(); });
ghost.addEventListener("pointerdown", (e) => { e.preventDefault(); acceptHint(); tIn.focus(); });
tIn.addEventListener("keydown", (e) => {
  if (e.key !== "Tab") cyc = null;
  if (e.key === "ArrowUp" && hIdx > 0) { tIn.value = hist[--hIdx]; e.preventDefault(); hint(); }
  else if (e.key === "ArrowDown") { hIdx = Math.min(hist.length, hIdx + 1); tIn.value = hist[hIdx] || ""; e.preventDefault(); hint(); }
  else if ((e.key === "ArrowRight" || e.key === "End") && tIn.selectionStart === tIn.value.length && ghost.dataset.full) { e.preventDefault(); acceptHint(); }
  else if (e.key === "Tab") {
    e.preventDefault();
    if (cyc) {
      cyc.i = (cyc.i + (e.shiftKey ? cyc.list.length - 1 : 1)) % cyc.list.length;
      setLast(cyc.base.slice(), cyc.list[cyc.i], false);
      ghost.innerHTML = ""; ghost.dataset.full = "";
      return;
    }
    const { parts, last, hits } = candidates(tIn.value);
    if (!hits.length) return;
    if (hits.length === 1) { setLast(parts, hits[0], true); hint(); return; }
    const common = lcp(hits);
    if (common.length > last.length) { setLast(parts, common, false); hint(); return; }
    print(hits.map((h) => `<span class="k">${esc(h)}</span>`).join("  "), "d");
    cyc = { list: hits, i: 0, base: parts };
    setLast(parts.slice(), hits[0], false);
    ghost.innerHTML = ""; ghost.dataset.full = "";
  }
});
addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || term.open || $("#lb").open) return;
  e.preventDefault();
  openTerm();
});
console.log(L("%cPsst. Press / for a terminal. There's a flag hidden somewhere: type ctf.", "%cPsst. Zmáčkni / a otevře se terminál. Někde je schovaná vlajka: napiš ctf."), "font: 13px monospace; color: #7fa6ae");
