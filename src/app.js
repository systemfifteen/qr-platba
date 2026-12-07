import QRCode from "qrcode";
import { parsePayment, cleanIban, ibanValid, fmtIban, SUPPORTED } from "./formats.js";
import { toBySquare, toEpc, revolutFields, revolutText } from "./outputs.js";
import { scanSource, scanPdf, loadImage, startCamera } from "./scan.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};

let cur = null;      // aktuálny model platby (po úpravách vo formulári)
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
  for (const t of texts) {
    try {
      const p = parsePayment(t);
      show(p, true);
      status("Hotovo – kód je rozlúštený.");
      if (fromCamera && navigator.vibrate) navigator.vibrate(60);
      return true;
    } catch (e) { lastErr = e; }
  }
  if (!fromCamera) status(lastErr?.message || "Nenašiel som platobný kód.", "err");
  return false;
}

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

function parseAmount(s) {
  s = String(s || "").replace(/\s| /g, "");
  if (!s) return null;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : NaN;
}

function show(p, save) {
  cur = { ...p };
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
  const extra = [...(p.extra || [])];
  if (p.link) extra.unshift(["Odkaz", p.link]);
  $("extra").replaceChildren(...extra.flatMap(([k, v]) => {
    const dd = el("dd");
    if (k === "Odkaz" && /^https:\/\//.test(v)) dd.append(el("a", { href: v, textContent: v, rel: "noopener noreferrer", target: "_blank" }));
    else dd.textContent = v;
    return [el("dt", { textContent: k }), dd];
  }));
  if (p.link && !p.iban) selectTab("t-rv");
  render();
  if (save) remember(p);
  if (matchMedia("(max-width: 899px)").matches) $("result").scrollIntoView({ behavior: "smooth", block: "start" });
}

function readForm() {
  const amount = parseAmount(fld("amount").value);
  fld("amount").classList.toggle("bad", Number.isNaN(amount));
  const iban = cleanIban(fld("iban").value);
  fld("iban").classList.toggle("bad", !!iban && !ibanValid(iban));
  Object.assign(cur, {
    name: fld("name").value.trim(),
    iban,
    amount: Number.isNaN(amount) ? null : amount,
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
F.forEach((k) => fld(k).addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { readForm(); render(); }, 180); }));
$("form").addEventListener("submit", (e) => e.preventDefault());
$("sqVer").addEventListener("change", () => render());

// ---------- výstupy ----------
async function qrInto(box, text, caption) {
  const svg = await QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 1, color: { dark: "#000000", light: "#ffffff" } });
  const tpl = document.createElement("template");
  tpl.innerHTML = svg; // SVG generuje knižnica qrcode, nie používateľský vstup
  const nodes = [tpl.content.firstElementChild];
  if (caption) nodes.push(el("div", { className: "cap", textContent: caption }));
  box.replaceChildren(...nodes);
}
function errInto(box, msg) {
  box.replaceChildren(el("div", { className: "err", textContent: msg }));
}
const amountCaption = (p) => (p.amount ? `${p.amount.toLocaleString("sk-SK", { minimumFractionDigits: 2 })} ${p.currency}` : "suma sa doplní v banke");

async function render() {
  if (!cur) return;
  const p = cur;
  // PAY by square
  try {
    const r = toBySquare(p, { version: $("sqVer").value });
    lastSq = r.qr;
    await qrInto($("sq"), r.qr, "PAY by square · " + amountCaption(p));
    $("sqNotes").replaceChildren(...r.notes.map((n) => el("li", { textContent: n })));
    $("sqSave").disabled = $("sqCopy").disabled = false;
  } catch (e) {
    lastSq = "";
    errInto($("sq"), e.message);
    $("sqNotes").replaceChildren();
    $("sqSave").disabled = $("sqCopy").disabled = true;
  }
  // Revolut
  const rows = revolutFields(p);
  $("rv").replaceChildren(...(rows.length ? rows.map(([k, v, copy]) => {
    const b = el("button", { className: "btn small", type: "button", textContent: "Kopírovať" });
    b.dataset.copy = copy ?? v;
    return el("div", { className: "rvrow" }, el("div", { className: "t" }, el("div", { className: "k", textContent: k }), el("div", { className: "v", textContent: v })), b);
  }) : [el("p", { className: "hint", textContent: "Žiadne údaje na skopírovanie." })]));
  // SEPA
  try {
    await qrInto($("epc"), toEpc(p).qr, "SEPA QR · " + amountCaption(p));
  } catch (e) { errInto($("epc"), e.message); }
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
$("rv").addEventListener("click", (e) => { const b = e.target.closest("button[data-copy]"); if (b) copy(b.dataset.copy, b); });
$("rvAll").addEventListener("click", (e) => cur && copy(revolutText(cur), e.currentTarget));
$("sqCopy").addEventListener("click", (e) => lastSq && copy(lastSq, e.currentTarget));

// uloženie PAY by square ako PNG (na mobile cez zdieľanie → Uložiť do Fotiek)
$("sqSave").addEventListener("click", async () => {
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
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
function remember(p) {
  try {
    const h = load().filter((x) => x.raw !== p.raw);
    h.unshift({ raw: p.raw, label: p.name || (p.iban ? fmtIban(p.iban) : p.format), amount: p.amount, currency: p.currency, at: new Date().toLocaleString("sk-SK", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) });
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
  if (x) try { show(parsePayment(x.raw), false); status(""); } catch (err) { status(err.message, "err"); }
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
