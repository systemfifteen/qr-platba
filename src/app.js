import QRCode from "qrcode";
import { parsePayment, cleanIban, ibanValid, fmtIban, SUPPORTED } from "./formats.js";
import { toBySquare, toEpc, revolutFields, revolutText, FieldError, DEFAULT_VERSION } from "./outputs.js";
import { parseAmount } from "./amount.js";
import { bicFromIban } from "./formats.js";
import { scanSource, scanPdf, loadImage, startCamera } from "./scan.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};

let cur = null;      // aktuálny model platby (po úpravách vo formulári)
let alts = [];       // všetky platobné kódy nájdené v jednom obrázku/PDF
let lastSq = "";     // posledný PAY by square reťazec
let stopCam = null;

// ---------- stav ----------
function status(msg, kind = "") {
  const s = $("status");
  s.textContent = msg;
  s.className = "status" + (kind ? " " + kind : "");
}

// ---------- podporované formáty ----------
$("fmts").replaceChildren(...SUPPORTED.map(([c, n]) => el("li", {}, el("b", { textContent: c + " " }), n)));

// ---------- spracovanie nájdeného kódu ----------
function handleTexts(texts, { fromCamera = false } = {}) {
  let lastErr = null;
  const found = [];
  for (const t of [...new Set(texts)]) {
    try { found.push(parsePayment(t)); } catch (e) { lastErr = e; }
  }
  if (!found.length) {
    if (!fromCamera) status(lastErr?.message || "Nenašiel som platobný kód.", "err");
    return false;
  }
  alts = found;
  show(found[0], true);
  status(found.length > 1 ? `Našiel som ${found.length} platobné kódy – zobrazený je prvý, prepnúť môžeš hore vo výsledku.` : "Hotovo – kód je rozlúštený.");
  if (fromCamera && navigator.vibrate) navigator.vibrate(60);
  return true;
}
function drawAlts() {
  const box = $("alts");
  box.hidden = alts.length < 2;
  if (alts.length < 2) { box.replaceChildren(); return; }
  box.replaceChildren(el("span", { textContent: `Kódov v súbore: ${alts.length}` }), ...alts.map((a, i) => {
    const b = el("button", { type: "button", textContent: `${i + 1}. ${a.format.split(" – ")[0]}${a.amount ? " · " + a.amount + " " + a.currency : ""}` });
    b.dataset.alt = i;
    b.setAttribute("aria-pressed", String(cur && cur.raw === a.raw));
    return b;
  }));
}
$("alts").addEventListener("click", (e) => { const b = e.target.closest("button[data-alt]"); if (b) show(alts[+b.dataset.alt], false); });

async function handleFile(file) {
  if (!file) return;
  stopCamera();
  status(file.type === "application/pdf" ? "Otváram PDF…" : "Hľadám QR kód…", "busy");
  try {
    let texts;
    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name || "")) {
      texts = await scanPdf(file, (m) => status(m, "busy"));
    } else {
      const img = await loadImage(file);
      texts = await scanSource(img);
      URL.revokeObjectURL(img.src);
    }
    if (!texts.length) {
      status("Kód som nenašiel. Skús ostrejšiu fotku zblízka, bez odleskov, alebo výrez len s QR kódom.", "err");
      return;
    }
    handleTexts(texts);
  } catch (e) {
    status("Chyba: " + (e?.message || e), "err");
  }
}

$("file").addEventListener("change", (e) => { handleFile(e.target.files[0]); e.target.value = ""; });
$("parseBtn").addEventListener("click", () => handleTexts([$("raw").value]));

// pretiahnutie a vloženie
const drop = $("drop");
["dragenter", "dragover"].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === "drop" || e.target === drop) drop.classList.remove("over"); }));
document.addEventListener("drop", (e) => {
  drop.classList.remove("over");
  const f = e.dataTransfer?.files?.[0];
  if (f) handleFile(f);
  else {
    const t = e.dataTransfer?.getData("text");
    if (t) handleTexts([t]);
  }
});
document.addEventListener("paste", (e) => {
  if (e.target.closest?.("input, textarea")) return;
  const items = [...(e.clipboardData?.items || [])];
  const img = items.find((i) => i.kind === "file");
  if (img) { e.preventDefault(); handleFile(img.getAsFile()); return; }
  const t = e.clipboardData?.getData("text");
  if (t) { e.preventDefault(); $("raw").value = t; handleTexts([t]); }
});

// ---------- kamera ----------
function stopCamera() {
  if (stopCam) { stopCam(); stopCam = null; }
  $("cam").hidden = true;
}
$("camStop").addEventListener("click", () => { stopCamera(); status(""); });
$("camBtn").addEventListener("click", async () => {
  if (stopCam) { stopCamera(); return; }
  $("cam").hidden = false;
  status("Namier kameru na QR kód…");
  try {
    let ignored = 0;
    stopCam = await startCamera($("video"), (texts) => {
      const ok = handleTexts(texts, { fromCamera: true });
      if (ok) { stopCam = null; $("cam").hidden = true; return true; }
      if (++ignored === 1) status("Vidím QR kód, ale nie platobný. Skúšam ďalej…");
      return false;
    });
  } catch (e) {
    stopCamera();
    const msg = e?.name === "NotAllowedError" ? "Prístup ku kamere je zamietnutý – povoľ ho v prehliadači, alebo použi Fotka / PDF." : (e?.message || "Kamera nejde.");
    status(msg, "err");
  }
});

// ---------- formulár ----------
const F = ["name", "iban", "amount", "currency", "vs", "due", "message", "bic", "reference", "ss", "ks"];
const fld = (k) => $("f-" + k);


function show(p, save) {
  cur = { ...p };
  if (!alts.some((a) => a.raw === p.raw)) alts = [p];
  $("empty").hidden = true;
  $("filled").hidden = false;
  $("fmt").textContent = p.format;
  $("warn").replaceChildren(...p.warnings.map((w) => el("li", { textContent: w })));
  fld("name").value = p.name || "";
  fld("iban").value = p.iban ? fmtIban(p.iban) : "";
  fld("amount").value = p.amount != null ? String(p.amount.toFixed(2)).replace(".", ",") : "";
  fld("currency").value = p.currency || "";
  fld("vs").value = p.vs || "";
  fld("due").value = p.dueDate || "";
  fld("message").value = p.message || "";
  fld("bic").value = p.bic || "";
  fld("reference").value = p.reference || "";
  fld("ss").value = p.ss || "";
  fld("ks").value = p.ks || "";
  drawExtra();
  if (p.link && !p.iban) selectTab("t-rv");
  drawAlts();
  render();
  if (save) remember(p);
  if (matchMedia("(max-width: 899px)").matches) $("result").scrollIntoView({ behavior: "smooth", block: "start" });
}

function drawExtra() {
  const p = cur;
  const extra = [...(p.extra || [])];
  if (p.link) extra.unshift(["Odkaz", p.link]);
  if (p.bicDerived) extra.push(["BIC", `${fld("bic").value} – doplnený podľa kódu banky (zoznam ČNB)`]);
  $("extra").replaceChildren(...extra.flatMap(([k, v]) => {
    const dd = el("dd");
    if (k === "Odkaz" && /^https:\/\//.test(v)) dd.append(el("a", { href: v, textContent: v, rel: "noopener noreferrer", target: "_blank" }));
    else dd.textContent = v;
    return [el("dt", { textContent: k }), dd];
  }));
}

function readForm() {
  const amount = parseAmount(fld("amount").value);
  fld("amount").classList.toggle("bad", Number.isNaN(amount));
  const iban = cleanIban(fld("iban").value);
  fld("iban").classList.toggle("bad", !!iban && !ibanValid(iban));
  // automaticky doplnený BIC patrí k IBANu → pri zmene IBANu ho prepočítaj (review Hermes P2)
  if (iban !== cur.iban && cur.bicDerived) {
    const b = bicFromIban(iban);
    fld("bic").value = b;
    cur.bicDerived = !!b;
    drawExtra();
  }
  Object.assign(cur, {
    name: fld("name").value.trim(),
    iban,
    amount,
    currency: fld("currency").value.trim().toUpperCase(),
    vs: fld("vs").value.trim(),
    dueDate: fld("due").value,
    message: fld("message").value.trim(),
    bic: fld("bic").value.trim().toUpperCase().replace(/\s/g, ""),
    reference: fld("reference").value.trim(),
    ss: fld("ss").value.trim(),
    ks: fld("ks").value.trim(),
  });
}
let t = null;
// Počas písania (180 ms oneskorenie) sú výstupy zastarané → kopírovanie a uloženie hneď vypni,
// render() ich znova zapne, ak sú údaje v poriadku (review Hermes 2. kolo).
function lockOutputs() {
  for (const b of [$("sqSave"), $("sqCopy"), $("rvAll"), ...$("rv").querySelectorAll("button[data-copy]")]) b.disabled = true;
}
F.forEach((k) => fld(k).addEventListener("input", () => { lockOutputs(); clearTimeout(t); t = setTimeout(() => { readForm(); render(); }, 180); }));
// Pred kopírovaním ešte raz prečítaj formulár – nikdy nekopíruj údaje s neplatnou sumou.
function freshOrNull() {
  if (!cur) return null;
  clearTimeout(t);
  readForm();
  if (Number.isNaN(cur.amount)) { render(); status("Sume nerozumiem – oprav ju, kým niečo skopíruješ.", "err"); return null; }
  return cur;
}
// ručne prepísaný BIC už nie je automatický
fld("bic").addEventListener("input", () => { if (cur?.bicDerived) { cur.bicDerived = false; drawExtra(); } });
$("form").addEventListener("submit", (e) => e.preventDefault());
const VKEY = "qrplatba-version";
try { const v = localStorage.getItem(VKEY); $("sqVer").value = v && [...$("sqVer").options].some((o) => o.value === v) ? v : DEFAULT_VERSION; } catch { $("sqVer").value = DEFAULT_VERSION; }
$("sqVer").addEventListener("change", () => { try { localStorage.setItem(VKEY, $("sqVer").value); } catch { /* nič */ } render(); });

// ---------- výstupy ----------
async function qrInto(box, text, caption) {
  const svg = await QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#000000", light: "#ffffff" } });
  const tpl = document.createElement("template");
  tpl.innerHTML = svg; // SVG generuje knižnica qrcode, nie používateľský vstup
  const nodes = [tpl.content.firstElementChild];
  if (caption) nodes.push(el("div", { className: "cap", textContent: caption }));
  box.replaceChildren(...nodes);
}
function errInto(box, msg, field) {
  const kids = [el("div", { className: "err", textContent: msg })];
  if (field) {
    const b = el("button", { className: "btn small fix", type: "button", textContent: field === "name" ? "Doplniť meno príjemcu" : "Opraviť" });
    b.addEventListener("click", () => { const f = fld(field); f.closest("details")?.setAttribute("open", ""); f.focus(); f.scrollIntoView({ block: "center", behavior: "smooth" }); });
    kids.push(b);
  }
  box.replaceChildren(...kids);
}
function markNeed(field) {
  for (const k of ["name", "iban", "currency", "amount"]) fld(k).classList.toggle("need", k === field);
}
// Čo je naozaj v kóde – vyrobený kód znova rozlúštime a ukážeme na kontrolu pred platbou
function checkLine(qr) {
  try {
    const b = parsePayment(qr);
    return "V kóde: " + [b.name, fmtIban(b.iban), b.amount ? `${b.amount.toFixed(2)} ${b.currency}` : `bez sumy (${b.currency})`, b.vs && `VS ${b.vs}`, b.ss && `SS ${b.ss}`, b.ks && `KS ${b.ks}`, b.reference, b.message && `„${b.message}“`, b.dueDate && `splatnosť ${b.dueDate}`].filter(Boolean).join(" · ");
  } catch { return ""; }
}
const amountCaption = (p) => (p.amount ? `${p.amount.toLocaleString("sk-SK", { minimumFractionDigits: 2 })} ${p.currency}` : "suma sa doplní v banke");

async function render() {
  if (!cur) return;
  const p = cur;
  const badAmount = Number.isNaN(p.amount);
  markNeed(badAmount ? "amount" : null);
  // PAY by square
  try {
    if (badAmount) throw new FieldError("amount", "Sume nerozumiem – napíš ju napr. ako 1234,50.");
    const r = toBySquare(p, { version: $("sqVer").value });
    lastSq = r.qr;
    await qrInto($("sq"), r.qr, "PAY by square · " + amountCaption(p));
    $("sqCheck").textContent = checkLine(r.qr);
    $("sqNotes").replaceChildren(...r.notes.map((n) => el("li", { textContent: n })));
    $("sqSave").disabled = $("sqCopy").disabled = false;
  } catch (e) {
    lastSq = "";
    errInto($("sq"), e.message, e instanceof FieldError ? e.field : null);
    if (e instanceof FieldError) markNeed(e.field);
    $("sqCheck").textContent = "";
    $("sqNotes").replaceChildren();
    $("sqSave").disabled = $("sqCopy").disabled = true;
  }
  // Revolut
  const rows = badAmount ? [] : revolutFields(p);
  $("rvAll").disabled = !rows.length;
  $("rv").replaceChildren(...(rows.length ? rows.map(([k, v, copy]) => {
    const b = el("button", { className: "btn small", type: "button", textContent: "Kopírovať" });
    b.dataset.copy = copy ?? v;
    return el("div", { className: "rvrow" }, el("div", { className: "t" }, el("div", { className: "k", textContent: k }), el("div", { className: "v", textContent: v })), b);
  }) : [el("p", { className: "hint", textContent: "Žiadne údaje na skopírovanie." })]));
  // SEPA
  try {
    if (badAmount) throw new FieldError("amount", "Sume nerozumiem – napíš ju napr. ako 1234,50.");
    const r = toEpc(p);
    await qrInto($("epc"), r.qr, "SEPA QR · " + amountCaption(p));
    $("epcNotes").replaceChildren(...r.notes.map((n) => el("li", { textContent: n })));
  } catch (e) {
    errInto($("epc"), e.message, e instanceof FieldError ? e.field : null);
    $("epcNotes").replaceChildren();
  }
}

// ---------- kopírovanie ----------
async function copy(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = el("textarea", { value: text });
    document.body.append(ta); ta.select();
    try { document.execCommand("copy"); } finally { ta.remove(); }
  }
  if (btn) {
    const o = btn.textContent;
    btn.textContent = "Skopírované"; btn.classList.add("ok");
    setTimeout(() => { btn.textContent = o; btn.classList.remove("ok"); }, 1400);
  }
}
$("rv").addEventListener("click", (e) => { const b = e.target.closest("button[data-copy]"); if (b && freshOrNull()) copy(b.dataset.copy, b); });
$("rvAll").addEventListener("click", (e) => { const p = freshOrNull(); if (p) copy(revolutText(p), e.currentTarget); });
$("sqCopy").addEventListener("click", async (e) => { if (!freshOrNull()) return; await render(); if (lastSq) copy(lastSq, e.currentTarget); });

// uloženie PAY by square ako PNG (na mobile cez zdieľanie → Uložiť do Fotiek)
$("sqSave").addEventListener("click", async () => {
  if (!freshOrNull()) return;
  await render();
  if (!lastSq || !cur) return;
  const c = document.createElement("canvas");
  await QRCode.toCanvas(c, lastSq, { errorCorrectionLevel: "M", margin: 3, width: 900, color: { dark: "#000000", light: "#ffffff" } });
  const out = document.createElement("canvas");
  out.width = c.width; out.height = c.height + 90;
  const x = out.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, out.width, out.height);
  x.drawImage(c, 0, 0);
  x.fillStyle = "#0b0b10"; x.font = "600 34px system-ui, sans-serif"; x.textAlign = "center";
  x.fillText(`PAY by square · ${amountCaption(cur)}`, out.width / 2, c.height + 20);
  x.font = "28px system-ui, sans-serif"; x.fillStyle = "#5b6168";
  x.fillText((cur.name || fmtIban(cur.iban)).slice(0, 48), out.width / 2, c.height + 62);
  const blob = await new Promise((r) => out.toBlob(r, "image/png"));
  const name = `paybysquare-${(cur.name || "platba").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 30)}.png`;
  const file = new File([blob], name, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] }) && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ files: [file], title: "PAY by square" }); return; } catch (e) { if (e?.name === "AbortError") return; }
  }
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});

// ---------- záložky ----------
function selectTab(id) {
  document.querySelectorAll('[role="tab"]').forEach((b) => {
    const on = b.id === id;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
    $(b.getAttribute("aria-controls")).hidden = !on;
  });
}
document.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest('[role="tab"]'); if (b) selectTab(b.id); });
document.querySelector(".tabs").addEventListener("keydown", (e) => {
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  const i = tabs.findIndex((b) => b.getAttribute("aria-selected") === "true");
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; selectTab(n.id); n.focus(); }
});

// ---------- história (iba v tomto zariadení) ----------
const KEY = "qrplatba-hist-v1";
const MAX_AGE = 30 * 864e5; // história sa po 30 dňoch sama zahodí
const load = () => {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || "[]");
    const keep = all.filter((x) => x.ts && Date.now() - x.ts < MAX_AGE);
    // staré záznamy naozaj zmaž, nielen skry (review Hermes P3)
    if (keep.length !== all.length) keep.length ? localStorage.setItem(KEY, JSON.stringify(keep)) : localStorage.removeItem(KEY);
    return keep;
  } catch { return []; }
};
function remember(p) {
  try {
    const h = load().filter((x) => x.raw !== p.raw);
    h.unshift({ ts: Date.now(), raw: p.raw, label: p.name || (p.iban ? fmtIban(p.iban) : p.format), amount: p.amount, currency: p.currency, at: new Date().toLocaleString("sk-SK", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) });
    localStorage.setItem(KEY, JSON.stringify(h.slice(0, 8)));
  } catch { /* súkromný režim */ }
  drawHist();
}
function drawHist() {
  const h = load();
  $("hist").replaceChildren(...(h.length ? [el("h3", { textContent: "Naposledy" }), ...h.map((x, i) => {
    const b = el("button", { type: "button" }, el("span", { textContent: x.label + (x.amount ? ` · ${x.amount} ${x.currency}` : "") }), el("span", { textContent: x.at || "" }));
    b.dataset.i = i;
    return b;
  })] : []));
  $("histClear").hidden = !h.length;
}
$("hist").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]");
  if (!b) return;
  const x = load()[+b.dataset.i];
  if (x) try { alts = []; show(parsePayment(x.raw), false); status(""); } catch (err) { status(err.message, "err"); }
});
$("histClear").addEventListener("click", () => { try { localStorage.removeItem(KEY); } catch { /* nič */ } drawHist(); });
drawHist();

// #raw=<text kódu> – priame otvorenie (napr. z iného nástroja); v hash časti, aby sa nedostal do logov servera
function fromHash() {
  if (!location.hash.startsWith("#raw=")) return;
  try { handleTexts([decodeURIComponent(location.hash.slice(5))]); } catch { /* zlý odkaz */ }
  history.replaceState(null, "", location.pathname);
}
window.addEventListener("hashchange", fromHash);
fromHash();
