/* phishalyzer in the browser. Same rules as the Python CLI
   (github.com/OPavlis10/Phishing-email-analyzer-), ported to JS.
   Everything runs on this page: the e-mail is never sent or stored. */

const CS = new URLSearchParams(location.search).get("lang") === "cs";
const L = (en, cs) => (CS ? cs : en);
const $ = (s) => document.querySelector(s);

/* ---------- tiny DOM helper: text only, never HTML from the e-mail ---------- */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v; else el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}

/* ---------- decoding ---------- */
function bytesToText(bytes, charset) {
  try { return new TextDecoder((charset || "utf-8").toLowerCase().replace(/^(us-ascii|ascii)$/, "utf-8")).decode(bytes); }
  catch (e) { return new TextDecoder("utf-8").decode(bytes); }
}
function b64Bytes(s) {
  const bin = atob(s.replace(/[^A-Za-z0-9+/=]/g, "").replace(/=+$/, (m) => m.slice(0, 2)));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function qpBytes(s) {
  s = s.replace(/=\r?\n/g, "");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { out.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else { const c = s.charCodeAt(i); if (c < 128) out.push(c); else out.push(...new TextEncoder().encode(s[i])); }
  }
  return new Uint8Array(out);
}
function decodeWords(v) {
  return (v || "").replace(/(=\?[^?]+\?[bqBQ]\?[^?]*\?=)\s+(?==\?)/g, "$1").replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bqBQ])\?([^?]*)\?=/g, (m, cs, enc, txt) => {
    try { return bytesToText(enc.toUpperCase() === "B" ? b64Bytes(txt) : qpBytes(txt.replace(/_/g, " ")), cs); } catch (e) { return m; }
  });
}

/* ---------- headers and MIME ---------- */
function splitHead(raw) {
  const m = raw.match(/\r?\n[ \t]*\r?\n/);
  return m ? [raw.slice(0, m.index), raw.slice(m.index + m[0].length)] : [raw, ""];
}
function parseHeaders(block) {
  const out = [];
  for (const line of block.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1][1] += " " + line.trim();
    else { const m = line.match(/^([!-9;-~]+):[ \t]*(.*)$/); if (m) out.push([m[1].toLowerCase(), m[2]]); }
  }
  return out;
}
const get = (hs, name) => { const x = hs.find(([k]) => k === name); return x ? x[1] : ""; };
const getAll = (hs, name) => hs.filter(([k]) => k === name).map(([, v]) => v);
function params(v) {
  const p = {};
  for (const m of (v || "").matchAll(/;\s*([\w*-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;\s]+)/g)) {
    let key = m[1].toLowerCase(), val = m[2].replace(/^"|"$/g, "");
    if (key.endsWith("*")) { key = key.slice(0, -1); const x = val.match(/^([^']*)'[^']*'(.*)$/); if (x) { try { val = bytesToText(Uint8Array.from(decodeURIComponent(x[2]).split("").map((c) => c.charCodeAt(0))), x[1]); } catch (e) { try { val = decodeURIComponent(x[2]); } catch (e2) {} } } }
    p[key] = decodeWords(val);
  }
  return p;
}
function walk(hs, body, acc, depth = 0) {
  const ct = get(hs, "content-type") || "text/plain";
  const type = ct.split(";")[0].trim().toLowerCase();
  const cp = params(ct);
  if (type.startsWith("multipart/") && cp.boundary && depth < 12) {
    const parts = body.split(new RegExp("^--" + cp.boundary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:--)?[ \\t]*$", "m"));
    for (const part of parts.slice(1)) {
      if (!part.trim()) continue;
      const [ph, pb] = splitHead(part.replace(/^\r?\n/, ""));
      walk(parseHeaders(ph), pb, acc, depth + 1);
    }
    return;
  }
  if (type === "message/rfc822" && depth < 12) { const [ph, pb] = splitHead(body); walk(parseHeaders(ph), pb, acc, depth + 1); return; }
  const cd = get(hs, "content-disposition");
  const name = params(cd).filename || cp.name || "";
  const cte = (get(hs, "content-transfer-encoding") || "").toLowerCase().trim();
  const bytes = () => { try { return cte === "base64" ? b64Bytes(body) : cte === "quoted-printable" ? qpBytes(body) : new TextEncoder().encode(body); } catch (e) { return new Uint8Array(); } };
  if (name || /^attachment/i.test(cd)) { acc.attachments.push({ name: name || L("(no name)", "(bez názvu)"), type, size: bytes().length }); return; }
  if (type === "text/html") acc.html += bytesToText(bytes(), cp.charset);
  else if (type === "text/plain" || !type) acc.text += bytesToText(bytes(), cp.charset);
}

/* ---------- addresses and domains ---------- */
const SL2 = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "co.jp", "com.br", "co.nz", "co.za", "com.tr", "com.cn", "com.mx", "com.pl", "com.ua"]);
function regDomain(x) {
  let host = (x || "").toLowerCase().trim().replace(/\.$/, "");
  if (host.includes("@")) host = host.split("@").pop();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) return host;
  const p = host.split(".");
  if (p.length <= 2) return host;
  return SL2.has(p.slice(-2).join(".")) ? p.slice(-3).join(".") : p.slice(-2).join(".");
}
function addr(v) {
  v = decodeWords(v || "").trim();
  if (!v) return { name: "", email: "", domain: "" };
  const m = v.match(/^(.*?)<\s*([^>\s]+)\s*>/);
  const email = (m ? m[2] : (v.match(/[^\s<>"',;]+@[^\s<>"',;]+/) || [""])[0]).toLowerCase();
  const name = m ? m[1].trim().replace(/^"|"$/g, "").replace(/\\"/g, '"').trim() : "";
  return { name, email, domain: email.includes("@") ? email.split("@").pop() : "" };
}
function countAddresses(v) { return (decodeWords(v).replace(/"(?:[^"\\]|\\.)*"/g, "").match(/[^\s<>,;]+@[^\s<>,;]+/g) || []).length; }

/* ---------- rule data, the same lists as the CLI ---------- */
const KNOWN_BRANDS = {
  "česká spořitelna": ["csas.cz", "ceskasporitelna.cz"], "ceska sporitelna": ["csas.cz", "ceskasporitelna.cz"],
  "komerční banka": ["kb.cz"], "komercni banka": ["kb.cz"], "čsob": ["csob.cz"], "csob": ["csob.cz"],
  "moneta": ["moneta.cz"], "fio banka": ["fio.cz"], "airbank": ["airbank.cz"], "air bank": ["airbank.cz"],
  "česká pošta": ["ceskaposta.cz"], "ceska posta": ["ceskaposta.cz"],
  "microsoft": ["microsoft.com", "outlook.com", "live.com", "office.com"], "google": ["google.com", "gmail.com"],
  "apple": ["apple.com", "icloud.com"], "paypal": ["paypal.com", "paypal.cz"], "amazon": ["amazon.com", "amazon.de"],
  "dhl": ["dhl.com", "dhl.cz", "dhl.de"], "dpd": ["dpd.com", "dpd.cz"], "ppl": ["ppl.cz"],
  "zásilkovna": ["zasilkovna.cz", "packeta.com"], "zasilkovna": ["zasilkovna.cz", "packeta.com"],
  "netflix": ["netflix.com"], "facebook": ["facebook.com", "facebookmail.com", "meta.com"],
};
const FREEMAIL = new Set(["gmail.com", "seznam.cz", "email.cz", "centrum.cz", "outlook.com", "hotmail.com", "yahoo.com", "protonmail.com", "proton.me", "icloud.com"]);
const SHORTENERS = new Set(["bit.ly", "tinyurl.com", "goo.gl", "t.co", "ow.ly", "is.gd", "buff.ly", "cutt.ly", "rb.gy", "shorturl.at", "tiny.cc", "s.id", "rebrand.ly", "1url.cz", "kr.cz"]);
const BRAND_DOMAINS = ["csas.cz", "kb.cz", "csob.cz", "moneta.cz", "fio.cz", "airbank.cz", "ceskaposta.cz", "zasilkovna.cz", "microsoft.com", "google.com", "apple.com", "paypal.com", "amazon.com", "dhl.com", "dpd.com", "ppl.cz", "netflix.com", "facebook.com", "seznam.cz", "mojebanka.cz"];
const DANGEROUS = new Set([".exe", ".scr", ".pif", ".com", ".bat", ".cmd", ".js", ".jse", ".vbs", ".vbe", ".wsf", ".hta", ".msi", ".jar", ".lnk", ".iso", ".img", ".ps1"]);
const MACRO = new Set([".docm", ".xlsm", ".pptm", ".dotm", ".xltm", ".xlam", ".ppam"]);
const LEGACY = new Set([".doc", ".xls", ".ppt"]);
const ARCHIVE = new Set([".zip", ".rar", ".7z", ".tar", ".gz"]);
const PRESSURE = /\b(urgent|immediately|within 24 hours|account (?:has been |will be )?(?:suspended|locked|closed)|verify your (?:account|identity)|confirm your (?:account|password)|unusual (?:sign-in|activity)|final notice)\b|okamžitě|ihned|do 24 hodin|pozastaven|zablokován|ověřte (?:svůj|své|si)|potvrďte (?:svůj|své)|neobvyklá aktivita|poslední upozornění/i;

function lev(a, b) {
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] !== b[j - 1])));
    prev = cur;
  }
  return prev[b.length];
}
// real domains that contain a brand name; not look-alikes
const BRAND_OWNED = new Set(["google-analytics.com", "googleusercontent.com", "amazon-adsystem.com", "paypal-communication.com", "paypal-community.com", "paypal-corp.com", "microsoft365.com", "seznam-zpravy.cz", "csob-leasing.cz", "moneta-leasing.cz", "dhl-news.com"]);
function looksLikeBrand(domain, host) {
  if (BRAND_DOMAINS.includes(domain) || BRAND_OWNED.has(domain)) return null;
  const name = domain.replace(/\.[^.]+$/, "");
  for (const bd of BRAND_DOMAINS) {
    const bn = bd.replace(/\.[^.]+$/, "");
    if (bn.length < 3) continue;
    const parts = name.split(/[-.]/);
    if (parts.includes(bn)) return bd;
    if (lev(name, bn) === 1 || (bn.length >= 6 && parts.some((p) => lev(p, bn) === 1))) return bd;
    // brand in a subdomain of someone else's domain: paypal.com.evil.ru, paypa1-login.evil.ru
    const sub = host && host !== domain ? host.slice(0, -domain.length - 1).split(/[-.]/) : [];
    if (sub.some((p) => p === bn || (bn.length >= 6 && lev(p, bn) === 1))) return bd;
  }
  return null;
}
const defang = (u) => u.replace(/^http/i, "hxxp").replace(/\./g, "[.]");

/* ---------- the analysis ---------- */
const SEV = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
function analyze(raw) {
  raw = raw.replace(/^﻿/, "").replace(/^\s+/, "");
  const [hb, body] = splitHead(raw);
  let hs = parseHeaders(hb);
  const hasHeaders = hs.filter(([k]) => ["from", "to", "subject", "received", "date", "message-id", "return-path", "mime-version"].includes(k)).length >= 2;
  const acc = { text: "", html: "", attachments: [] };
  if (hasHeaders) walk(hs, body, acc); else { hs = []; acc.text = raw; }

  const F = [];
  const add = (id, sev, title, why, ev) => F.push({ id, sev, title, why, ev: ev || [] });

  /* identity */
  const fromRaw = getAll(hs, "from");
  const from = addr(fromRaw[0]);
  const fromDom = regDomain(from.domain);
  if (fromRaw.length > 1 || (fromRaw[0] && countAddresses(fromRaw[0]) > 1)) add("multiple_from", "critical",
    L("More than one sender", "Víc než jeden odesílatel"),
    L("The From line names several senders. Real mail servers don't produce this; it's a trick to show one address and send from another.", "Řádek Od uvádí víc odesílatelů. Skutečné poštovní servery tohle nedělají, je to trik, jak ukázat jednu adresu a poslat z jiné."), fromRaw.map(decodeWords));
  const rp = addr(get(hs, "return-path"));
  if (from.email && rp.email && regDomain(rp.domain) !== fromDom) add("return_path_mismatch", "medium",
    L("Bounce address is on another domain", "Adresa pro vrácení je na jiné doméně"),
    L("Return-Path (where bounces go) isn't on the sender's domain. Newsletters do this legitimately, scams do it too.", "Return-Path (kam se vrací nedoručené zprávy) není na doméně odesílatele. Newslettery to dělají legálně, podvodníci taky."), [`From: ${from.email}`, `Return-Path: ${rp.email}`]);
  const rt = addr(get(hs, "reply-to"));
  if (from.email && rt.email && regDomain(rt.domain) !== fromDom) add("reply_to_mismatch", "high",
    L("Your reply would go somewhere else", "Odpověď by šla jinam"),
    L("If you press Reply, your answer goes to a different domain than the one the e-mail claims to come from. A classic way to collect replies from victims.", "Když dáš Odpovědět, odpověď půjde na jinou doménu, než ze které e-mail údajně přišel. Klasický způsob, jak sbírat odpovědi obětí."), [`From: ${from.email}`, `Reply-To: ${rt.email}`]);
  if (from.name) {
    const nl = from.name.toLowerCase();
    for (const m of nl.matchAll(/\b([a-z0-9][a-z0-9.-]*\.[a-z]{2,})\b/g)) {
      if (regDomain(m[1]) !== fromDom && m[1].includes(".") && !m[1].includes("@")) {
        add("display_name_domain_mismatch", "high", L("The name shows a different domain", "Jméno ukazuje jinou doménu"),
          L("The sender's name contains a web address that doesn't match the real address behind it.", "Jméno odesílatele obsahuje webovou adresu, která nesedí se skutečnou adresou za ním."), [`${L("name", "jméno")}: ${from.name}`, `${L("address", "adresa")}: ${from.email}`]);
        break;
      }
    }
    for (const [brand, legit] of Object.entries(KNOWN_BRANDS)) {
      if (new RegExp(`(^|[^\\p{L}])${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}]|$)`, "u").test(nl) && !legit.includes(fromDom)) {
        add("display_name_brand_spoof", FREEMAIL.has(fromDom) ? "high" : "medium", L(`Pretends to be ${from.name}`, `Vydává se za ${from.name}`),
          FREEMAIL.has(fromDom)
            ? L("A company name in the sender, but the address is a free mailbox anyone can create. Companies don't write from those.", "Jméno firmy v odesílateli, ale adresa je bezplatná schránka, kterou si založí kdokoli. Firmy z takových nepíšou.")
            : L("A known company name in the sender, but the address isn't on that company's domain.", "Známá firma ve jménu odesílatele, ale adresa není na doméně té firmy."),
          [`${from.name} <${from.email}>`, `${L("expected", "čekal bych")}: ${legit.join(", ")}`]);
        break;
      }
    }
  }

  const fb = from.domain && looksLikeBrand(fromDom, from.domain);
  if (fb) add("sender_lookalike_domain", "high", L(`Sender domain imitates ${fb}`, `Doména odesílatele napodobuje ${fb}`),
    L(`The e-mail comes from ${from.domain}, made to look like ${fb}.`, `E-mail přišel z ${from.domain}, která má vypadat jako ${fb}.`), [from.email]);

  /* authentication results from the receiving server */
  const ar = getAll(hs, "authentication-results")[0] || "";
  const auth = {};
  for (const m of ar.matchAll(/\b(spf|dkim|dmarc)\s*=\s*([a-z]+)/gi)) { const k = m[1].toLowerCase(); if (!auth[k]) auth[k] = m[2].toLowerCase(); }
  const rspf = get(hs, "received-spf").match(/^\s*(\w+)/);
  if (!auth.spf && rspf) auth.spf = rspf[1].toLowerCase();
  if (hasHeaders && !ar && !rspf) add("auth_results_missing", "info", L("No authentication results", "Chybí výsledky ověření"),
    L("The e-mail has no SPF/DKIM/DMARC results, so I can't tell if the sender's server was allowed to send it. Copying the full original from your mailbox usually includes them.", "E-mail nemá výsledky SPF/DKIM/DMARC, takže nepoznám, jestli server odesílatele směl zprávu poslat. Když zkopíruješ celý originál ze schránky, většinou tam jsou."));
  const authSev = { dmarc: "high", dkim: "medium", spf: "medium" };
  for (const k of ["dmarc", "dkim", "spf"]) {
    if (auth[k] === "fail" || (k === "spf" && auth[k] === "softfail")) add(`${k}_fail`, authSev[k], L(`${k.toUpperCase()} check failed`, `Kontrola ${k.toUpperCase()} selhala`),
      { dmarc: L("DMARC failed: the domain owner says mail like this isn't theirs. Strongest sign of a forged sender.", "DMARC selhal: majitel domény říká, že takový e-mail není jeho. Nejsilnější znak podvrženého odesílatele."),
        dkim: L("DKIM failed: the digital signature doesn't match, the message was forged or changed on the way.", "DKIM selhal: digitální podpis nesedí, zpráva je podvržená nebo se cestou změnila."),
        spf: L("SPF failed: the server that sent this isn't allowed to send mail for that domain.", "SPF selhal: server, který zprávu poslal, nesmí posílat poštu za tuhle doménu.") }[k], [`${k}=${auth[k]}`]);
  }

  /* links */
  const links = [];
  const seen = new Set();
  const pushLink = (href, text, src) => {
    href = (href || "").trim();
    if (!/^https?:\/\//i.test(href)) return;
    if (seen.has(href)) return; seen.add(href);
    let host = "";
    try { host = new URL(href).hostname.toLowerCase(); } catch (e) { const m = href.match(/^https?:\/\/([^/?#:]+)/i); host = m ? m[1].toLowerCase() : ""; }
    links.push({ href, text: (text || "").replace(/\s+/g, " ").trim(), src, host, domain: regDomain(host), rawHost: (href.match(/^https?:\/\/([^/?#:]+)/i) || [, ""])[1] });
  };
  let htmlText = "";
  if (acc.html) {
    const doc = new DOMParser().parseFromString(acc.html, "text/html"); // inert: nothing loads, nothing runs
    for (const a of doc.querySelectorAll("a[href]")) pushLink(a.getAttribute("href"), a.textContent, "html");
    htmlText = doc.body ? doc.body.textContent : "";
  }
  const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi;
  const shown = new Set(links.map((l) => l.text));
  for (const t of [acc.text, htmlText]) for (const m of (t || "").matchAll(URL_RE)) {
    const u = m[0].replace(/[.,;:!?]+$/, "");
    if (t === htmlText && shown.has(u)) continue; // that's the visible text of a link, not a link
    pushLink(u, "", "text");
  }

  const once = new Set();
  const flag = (id, sev, title, why, ev, dedupe) => { if (dedupe && once.has(id + dedupe)) return; once.add(id + dedupe); add(id, sev, title, why, ev); };
  for (const l of links) {
    const tm = l.text.match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/:?#]|$)/i);
    if (tm && regDomain(tm[1]) !== l.domain) flag("link_text_mismatch", "high", L("A link lies about where it goes", "Odkaz lže, kam vede"),
      L("The link text shows one address, but clicking it opens a different one. The most common phishing trick.", "Text odkazu ukazuje jednu adresu, ale po kliknutí se otevře jiná. Nejčastější trik phishingu."),
      [`${L("shows", "ukazuje")}: ${l.text}`, `${L("opens", "otevře")}: ${defang(l.href)}`], l.href);
    if (/[^\x00-\x7f]/.test(l.rawHost) || /(^|\.)xn--/.test(l.host)) flag("punycode_domain", "high", L("Look-alike characters in a link", "Podobně vypadající znaky v odkazu"),
      L("The address uses letters from other alphabets that look like normal ones (е vs e). Made to look like a real site.", "Adresa používá písmena z jiných abeced, která vypadají jako běžná (е vs e). Má to vypadat jako skutečný web."), [defang(l.href)], l.host);
    if (SHORTENERS.has(l.domain) || SHORTENERS.has(l.host)) flag("url_shortener", "medium", L("Shortened link hides the target", "Zkrácený odkaz skrývá cíl"),
      L("A link shortener hides where the link really goes until you click.", "Zkracovač odkazů schová, kam odkaz doopravdy vede, dokud neklikneš."), [defang(l.href)], l.host);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(l.host)) flag("ip_url", "medium", L("Link to a bare IP address", "Odkaz na holou IP adresu"),
      L("Real companies link to their domain, not to a server's raw IP address.", "Skutečné firmy odkazují na svou doménu, ne na holou IP adresu serveru."), [defang(l.href)], l.host);
    const b = looksLikeBrand(l.domain, l.host);
    if (b) flag("brand_lookalike_domain", "high", L(`Fake ${b} address`, `Falešná adresa ${b}`),
      L(`The link goes to ${l.host}, made to look like ${b}. Typo-squatting: one letter off, or the brand name glued into another domain.`, `Odkaz vede na ${l.host}, která má vypadat jako ${b}. Typosquatting: jedno písmeno vedle, nebo název značky přilepený do jiné domény.`),
      [defang(l.href)], l.host);
  }

  /* attachments */
  for (const a of acc.attachments) {
    const n = a.name.toLowerCase().trim();
    const exts = (n.match(/\.[a-z0-9]{1,5}/g) || []);
    const last = (n.match(/\.[a-z0-9]{1,5}$/) || [""])[0];
    if (/[‮‎‏]|\s{3,}/.test(a.name)) add("attachment_name_suspicious_chars", "medium", L("Hidden characters in a file name", "Skryté znaky v názvu souboru"),
      L("The file name contains invisible or reversing characters, used to disguise the real extension.", "Název souboru obsahuje neviditelné nebo obracející znaky, které maskují skutečnou příponu."), [a.name]);
    if (DANGEROUS.has(last)) add("dangerous_extension", "critical", L("Attached program", "Přiložený program"),
      L(`${a.name} is a file that runs code when opened. Never open it.`, `${a.name} je soubor, který po otevření spustí kód. Nikdy ho neotvírej.`), [a.name]);
    if (exts.length >= 2 && (DANGEROUS.has(last) || MACRO.has(last))) add("double_extension", "high", L("Double extension", "Dvojitá přípona"),
      L("The name pretends to be a document (like .pdf) but the real type is the last part.", "Název předstírá dokument (třeba .pdf), ale skutečný typ je poslední část."), [a.name]);
    if (MACRO.has(last)) add("macro_format", "high", L("Office file with macros", "Office soubor s makry"),
      L("This format can run macros, a common way to install malware.", "Tenhle formát umí spouštět makra, běžný způsob, jak nainstalovat malware."), [a.name]);
    if (LEGACY.has(last)) add("legacy_office_format", "medium", L("Old Office format", "Starý formát Office"),
      L("Old .doc/.xls/.ppt files can hide macros without showing it in the name.", "Staré soubory .doc/.xls/.ppt můžou skrývat makra, aniž by to bylo poznat z názvu."), [a.name]);
    if (ARCHIVE.has(last)) add("archive_attachment", "low", L("Archive attached", "Přiložený archiv"),
      L("An archive can carry a program inside. The CLI looks inside archives; the browser version doesn't.", "Archiv může v sobě nést program. Verze pro příkazový řádek se do archivů podívá, verze v prohlížeči ne."), [a.name]);
  }

  /* pressure language (extra in the web version, doesn't move the verdict) */
  const all = [decodeWords(get(hs, "subject")), acc.text, htmlText].join("\n");
  const pm = all.match(PRESSURE);
  if (pm) add("pressure_language", "low", L("Pressure to act fast", "Tlak na rychlou reakci"),
    L("Scams rush you so you don't stop and check. A real company gives you time.", "Podvody spěchají, abys nezastavil a neověřil si to. Skutečná firma ti dá čas."), [`„${pm[0]}“`]);

  /* verdict: rules, not a score */
  const n = (s) => F.filter((f) => f.sev === s).length;
  const verdict = n("critical") >= 1 || n("high") >= 2 ? "malicious" : n("high") === 1 || n("medium") >= 3 ? "suspicious" : "clean";
  F.sort((a, b) => SEV[b.sev] - SEV[a.sev]);
  return { verdict, findings: F, links, attachments: acc.attachments, hasHeaders, auth, from, rt, rp,
    subject: decodeWords(get(hs, "subject")), date: get(hs, "date"), bodyLen: (acc.text + htmlText).trim().length };
}

/* ---------- rendering ---------- */
const SEV_NAME = { critical: L("critical", "kritické"), high: L("high", "vysoké"), medium: L("medium", "střední"), low: L("low", "nízké"), info: L("info", "info") };
const VERDICT = {
  malicious: [L("Phishing", "Phishing"), L("This looks like a scam. Don't click anything, don't reply and don't open attachments. Delete it, or report it as phishing in your mailbox.", "Tohle vypadá jako podvod. Na nic neklikej, neodpovídej a neotvírej přílohy. Smaž ho, nebo ho ve schránce nahlas jako phishing.")],
  suspicious: [L("Suspicious", "Podezřelé"), L("Something is off. If it claims to be from a company, don't use its links: open the company's site or app yourself and check there.", "Něco nesedí. Jestli se e-mail vydává za firmu, nepoužívej jeho odkazy: otevři si web nebo aplikaci firmy sám a ověř si to tam.")],
  clean: [L("No red flags", "Bez varovných znaků"), L("None of the checks fired. That doesn't prove it's safe, only that it doesn't use the usual tricks. If something still feels wrong, trust that.", "Žádná kontrola se nespustila. To nedokazuje, že je bezpečný, jen že nepoužívá obvyklé triky. Když ti pořád něco nesedí, věř tomu.")],
};
function render(r) {
  const out = $("#result");
  out.replaceChildren();
  const [vt, vd] = VERDICT[r.verdict];
  out.append(h("section", { class: `verdict v-${r.verdict}`, "aria-live": "polite" },
    h("p", { class: "m" }, L("Verdict", "Verdikt")),
    h("h2", {}, vt),
    h("p", {}, vd),
    !r.hasHeaders ? h("p", { class: "note" }, L("I only got the text of the message, so I couldn't check the sender. For the full check, paste the original (see “How do I get the whole e-mail?”).", "Dostal jsem jen text zprávy, takže jsem nemohl ověřit odesílatele. Pro celou kontrolu vlož originál (viz „Jak získám celý e-mail?“).")) : null));

  if (r.hasHeaders) {
    const chip = (k) => { const v = r.auth[k] || "—"; return h("span", { class: `chip a-${v === "pass" ? "ok" : v === "fail" || v === "softfail" ? "bad" : "na"}` }, `${k} ${v}`); };
    out.append(h("section", { class: "card" },
      h("p", { class: "m" }, L("The message", "Zpráva")),
      h("dl", { class: "kv" },
        h("dt", {}, L("From", "Od")), h("dd", {}, r.from.name ? `${r.from.name} <${r.from.email}>` : r.from.email || "—"),
        r.rt.email ? [h("dt", {}, L("Reply goes to", "Odpověď jde na")), h("dd", {}, r.rt.email)] : null,
        r.rp.email ? [h("dt", {}, "Return-Path"), h("dd", {}, r.rp.email)] : null,
        h("dt", {}, L("Subject", "Předmět")), h("dd", {}, r.subject || "—"),
        r.date ? [h("dt", {}, L("Date", "Datum")), h("dd", {}, r.date)] : null,
        h("dt", {}, L("Checks", "Ověření")), h("dd", { class: "chips" }, chip("spf"), chip("dkim"), chip("dmarc")))));
  }

  out.append(h("section", { class: "card" },
    h("p", { class: "m" }, L(`Findings · ${r.findings.length}`, `Nálezy · ${r.findings.length}`)),
    r.findings.length ? h("ol", { class: "finds" }, r.findings.map((f) => h("li", { class: `s-${f.sev}` },
      h("span", { class: "sev" }, SEV_NAME[f.sev]),
      h("div", {}, h("h3", {}, f.title), h("p", {}, f.why), f.ev.length ? h("ul", { class: "ev" }, f.ev.map((e) => h("li", {}, e))) : null))))
      : h("p", { class: "empty" }, L("Nothing found.", "Nic jsem nenašel."))));

  if (r.links.length) out.append(h("section", { class: "card" },
    h("p", { class: "m" }, L(`Links · ${r.links.length} (defanged, not clickable)`, `Odkazy · ${r.links.length} (zneškodněné, nedají se kliknout)`)),
    h("ul", { class: "links" }, r.links.slice(0, 40).map((l) => h("li", {}, h("code", {}, defang(l.href)), l.text && l.text !== l.href ? h("span", {}, `${L("text", "text")}: ${l.text}`) : null))),
    r.links.length > 40 ? h("p", { class: "empty" }, L(`…and ${r.links.length - 40} more`, `…a dalších ${r.links.length - 40}`)) : null));
  if (r.attachments.length) out.append(h("section", { class: "card" },
    h("p", { class: "m" }, L(`Attachments · ${r.attachments.length}`, `Přílohy · ${r.attachments.length}`)),
    h("ul", { class: "links" }, r.attachments.map((a) => h("li", {}, h("code", {}, a.name), h("span", {}, `${a.type} · ${a.size.toLocaleString(CS ? "cs-CZ" : "en-GB")} B`))))));
  out.hidden = false;
  out.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

/* ---------- example: a made-up phishing e-mail ---------- */
const EXAMPLE = `Return-Path: <bounce@mailer-77.ru>
Authentication-Results: mx.example.net; spf=fail smtp.mailfrom=mailer-77.ru; dkim=none; dmarc=fail header.from=paypa1-support.com
Received: from mailer-77.ru (unknown [185.0.2.44]) by mx.example.net; Thu, 10 Dec 2026 07:12:09 +0100
From: "PayPal Security" <service@paypa1-support.com>
Reply-To: paypal.recovery.team@gmail.com
To: you@example.net
Subject: =?utf-8?B?WW91ciBhY2NvdW50IGhhcyBiZWVuIHN1c3BlbmRlZA==?=
Date: Thu, 10 Dec 2026 07:12:01 +0100
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="b1"

--b1
Content-Type: text/html; charset=utf-8
Content-Transfer-Encoding: quoted-printable

<p>Dear customer,</p><p>We noticed unusual sign-in activity. Your account will be closed=
 within 24 hours unless you verify your identity.</p>
<p><a href=3D"https://paypa1-support.com/login?id=3D8812">https://www.paypal.com/signin</a></p>
<p>Or use this link: <a href=3D"https://bit.ly/3xPpL9">verify now</a></p>

--b1
Content-Type: application/octet-stream; name="statement_2026.pdf.exe"
Content-Disposition: attachment; filename="statement_2026.pdf.exe"
Content-Transfer-Encoding: base64

TVqQAAMAAAAEAAAA//8AALgAAAAAAAAAQAAAAAAAAAA=
--b1--
`;

/* ---------- wiring ---------- */
const ta = $("#mail");
function run() {
  const v = ta.value;
  if (!v.trim()) { ta.focus(); $("#hint").textContent = L("Paste an e-mail first.", "Nejdřív vlož e-mail."); return; }
  $("#hint").textContent = "";
  try { render(analyze(v)); window.opCount && window.opCount("phish-check"); }
  catch (e) { $("#hint").textContent = L("I couldn't read that. Is it the whole e-mail?", "Tohle jsem nepřečetl. Je to celý e-mail?"); }
}
$("#check").addEventListener("click", run);
$("#example").addEventListener("click", () => { ta.value = EXAMPLE; run(); });
$("#clear").addEventListener("click", () => { ta.value = ""; $("#result").hidden = true; $("#result").replaceChildren(); ta.focus(); });
ta.addEventListener("paste", () => setTimeout(run, 0));
const readFile = (file) => { if (!file) return; if (file.size > 25e6) { $("#hint").textContent = L("That file is over 25 MB.", "Soubor má přes 25 MB."); return; } file.text().then((t) => { ta.value = t; run(); }); };
$("#file").addEventListener("change", (e) => readFile(e.target.files[0]));
ta.addEventListener("dragover", (e) => { e.preventDefault(); ta.classList.add("drop"); });
ta.addEventListener("dragleave", () => ta.classList.remove("drop"));
ta.addEventListener("drop", (e) => { e.preventDefault(); ta.classList.remove("drop"); readFile(e.dataTransfer.files[0]); });
for (const b of document.querySelectorAll(".how [role=tab]")) b.addEventListener("click", () => {
  for (const x of document.querySelectorAll(".how [role=tab]")) x.setAttribute("aria-selected", x === b);
  for (const p of document.querySelectorAll(".how [role=tabpanel]")) p.hidden = p.id !== b.getAttribute("aria-controls");
});

/* language: ?lang=cs, the HTML carries both */
if (CS) {
  document.documentElement.lang = "cs";
  for (const el of document.querySelectorAll("[data-cs]")) el.textContent = el.dataset.cs;
  for (const el of document.querySelectorAll("[data-cs-ph]")) el.placeholder = el.dataset.csPh;
  for (const el of document.querySelectorAll("[data-cs-href]")) el.href = el.dataset.csHref;
  document.title = "Kontrola phishingu · Ondřej Pavlis";
}
