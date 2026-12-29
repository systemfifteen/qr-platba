// Rozpoznanie platobných QR/čiarových kódov používaných v Európe → jednotný model platby.
// Všetko beží v prehliadači, nič sa neposiela na server.
//
// Jednotný model:
// { format, iban, bic, name, amount (number|null), currency, vs, ss, ks,
//   reference, message, dueDate ('YYYY-MM-DD'|''), localAccount, extra: [[label, value]], warnings: [] }

import { decode as decodeBySquare } from "bysquare/pay";
import { BIC_CZ } from "./bic-cz.js";

// ---------- IBAN ----------
export function cleanIban(s) {
  return String(s || "").replace(/[\s-]/g, "").toUpperCase();
}
export function ibanValid(iban) {
  iban = cleanIban(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const r = iban.slice(4) + iban.slice(0, 4);
  let m = 0;
  for (const c of r) {
    const v = c >= "A" ? String(c.charCodeAt(0) - 55) : c;
    for (const d of v) m = (m * 10 + +d) % 97;
  }
  return m === 1;
}
export function fmtIban(iban) {
  return cleanIban(iban).replace(/(.{4})/g, "$1 ").trim();
}
// Národný tvar účtu (to, čo pýta Revolut pri domácej mene)
export function localAccount(iban) {
  iban = cleanIban(iban);
  let m;
  if ((m = /^CZ\d{2}(\d{4})(\d{6})(\d{10})$/.exec(iban))) {
    const pre = m[2].replace(/^0+/, ""), num = m[3].replace(/^0+/, "");
    return { label: "Číslo účtu (CZ)", value: `${pre ? pre + "-" : ""}${num}/${m[1]}`, account: (pre ? pre + "-" : "") + num, bank: m[1] };
  }
  if ((m = /^SK\d{2}(\d{4})(\d{6})(\d{10})$/.exec(iban))) {
    const pre = m[2].replace(/^0+/, ""), num = m[3].replace(/^0+/, "");
    return { label: "Číslo účtu (SK)", value: `${pre ? pre + "-" : ""}${num}/${m[1]}`, account: (pre ? pre + "-" : "") + num, bank: m[1] };
  }
  if ((m = /^PL(\d{26})$/.exec(iban))) {
    return { label: "Číslo účtu NRB (PL)", value: m[1].replace(/^(\d{2})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})(\d{4})$/, "$1 $2 $3 $4 $5 $6 $7"), account: m[1] };
  }
  if ((m = /^HU\d{2}(\d{24})$/.exec(iban))) {
    return { label: "Číslo účtu (HU)", value: m[1].replace(/^(\d{8})(\d{8})(\d{8})$/, "$1-$2-$3"), account: m[1] };
  }
  if ((m = /^GB\d{2}[A-Z]{4}(\d{6})(\d{8})$/.exec(iban))) {
    return { label: "Sort code / Account", value: `${m[1].replace(/(\d{2})(?=\d)/g, "$1-")} / ${m[2]}`, account: m[2], bank: m[1] };
  }
  return null;
}

function blank(format) {
  return { format, iban: "", bic: "", name: "", amount: null, currency: "EUR", vs: "", ss: "", ks: "", reference: "", message: "", dueDate: "", extra: [], warnings: [] };
}
// Varovania z parsovania polí (suma, dátum) – parsePayment ich pripojí k výsledku.
let fieldWarnings = [];
// Suma s bodkou ako desatinnou čiarkou (formát QR štandardov). Nečitateľná hodnota → null + varovanie,
// nikdy nie „skoro správne“ číslo.
const num = (s) => {
  if (s == null || String(s).trim() === "") return null;
  const t = String(s).trim();
  if (!/^\d+(\.\d+)?$/.test(t)) { fieldWarnings.push(`Sumu „${t}“ v kóde neviem prečítať – doplň ju ručne podľa faktúry.`); return null; }
  const n = Number(t);
  return n > 0 ? Math.round(n * 100) / 100 : null;
};
const ymd = (s) => {
  const t = String(s || "").trim();
  if (!t) return "";
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(t);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!m || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) {
    fieldWarnings.push(`Dátum splatnosti „${t}“ nie je platný dátum – vynechal som ho.`);
    return "";
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
};

// ---------- CZ: QR Platba (SPAYD) ----------
function parseSpayd(t) {
  if (!/^SPD\*\d\.\d\*/i.test(t)) return null;
  const o = {};
  for (const p of t.split("*").slice(2)) {
    const i = p.indexOf(":");
    if (i < 0) continue;
    let v = p.slice(i + 1);
    try { v = decodeURIComponent(v.replace(/\+/g, "%2B")); } catch { /* nechaj */ }
    o[p.slice(0, i).toUpperCase()] = v;
  }
  const r = blank("CZ – QR Platba (SPAYD)");
  const [iban, bic] = (o.ACC || "").split("+");
  r.iban = cleanIban(iban);
  r.bic = (bic || "").trim();
  r.amount = num(o.AM);
  r.currency = (o.CC || "CZK").toUpperCase();
  r.name = o.RN || "";
  r.message = o.MSG || "";
  r.vs = o["X-VS"] || "";
  r.ss = o["X-SS"] || "";
  r.ks = o["X-KS"] || "";
  r.reference = o.RF || "";
  r.dueDate = ymd(o.DT);
  if (o["X-ID"]) r.extra.push(["Identifikátor", o["X-ID"]]);
  if (o["ALT-ACC"]) r.extra.push(["Alternatívne účty", o["ALT-ACC"]]);
  if (o["X-URL"]) r.extra.push(["URL", o["X-URL"]]);
  return r;
}

// ---------- SK: PAY by square ----------
function parseBySquare(t) {
  if (!/^[0-9A-V]{20,}$/.test(t)) return null;
  let model;
  try { model = decodeBySquare(t); } catch { return null; }
  const p = model?.payments?.[0];
  if (!p) return null;
  const r = blank("SK – PAY by square");
  const acc = p.bankAccounts?.[0] || {};
  r.iban = cleanIban(acc.iban);
  r.bic = acc.bic || "";
  r.amount = num(p.amount);
  r.currency = p.currencyCode || "EUR";
  r.name = p.beneficiary?.name || "";
  r.message = p.paymentNote || "";
  r.vs = p.variableSymbol || "";
  r.ss = p.specificSymbol || "";
  r.ks = p.constantSymbol || "";
  r.reference = p.originatorsReferenceInformation || "";
  r.dueDate = ymd(p.paymentDueDate);
  if (model.payments.length > 1) r.warnings.push(`Kód obsahuje ${model.payments.length} platby, zobrazená je prvá.`);
  if (p.type && p.type !== 1) r.warnings.push("Kód je trvalý príkaz alebo inkaso, zobrazené sú len údaje jednorazovej platby.");
  return r;
}

// ---------- EÚ: EPC QR / GiroCode (DE, AT, NL, BE, FI…) ----------
function parseEpc(t) {
  const L = t.split(/\r?\n/);
  if (L[0]?.trim() !== "BCD" || !/^SCT/.test(L[3]?.trim() || "")) return null;
  const r = blank("EÚ – SEPA QR (EPC / GiroCode)");
  r.bic = (L[4] || "").trim();
  r.name = (L[5] || "").trim();
  r.iban = cleanIban(L[6]);
  const amRaw = (L[7] || "").trim();
  const am = /^([A-Z]{3})(\d+(\.\d{1,2})?)$/.exec(amRaw);
  r.currency = am ? am[1] : "EUR";
  r.amount = am ? num(am[2]) : null;
  if (amRaw && !am) r.warnings.push(`Sumu „${amRaw}“ v SEPA kóde neviem prečítať – doplň ju ručne podľa faktúry.`);
  if (L[8]?.trim()) r.extra.push(["Kód účelu", L[8].trim()]);
  r.reference = (L[9] || "").trim();
  r.message = (L[10] || "").trim();
  if (L[11]?.trim()) r.extra.push(["Info pre platiteľa", L[11].trim()]);
  return r;
}

// ---------- PL: rekomendacja ZBP (NIP|PL|NRB|kwota|nazwa|tytuł|…) ----------
function parsePoland(t) {
  const f = t.split("|");
  if (f.length < 6) return null;
  const nrb = (f[2] || "").replace(/\s/g, "");
  if (!/^\d{26}$/.test(nrb) || !/^[A-Z]{2}$/.test((f[1] || "").trim())) return null;
  const r = blank("PL – kód QR (rekomendacja ZBP)");
  const cc = f[1].trim();
  r.iban = cc + nrb;
  r.currency = "PLN";
  const gr = (f[3] || "").replace(/\D/g, "");
  r.amount = gr && +gr > 0 ? +gr / 100 : null;
  r.name = (f[4] || "").trim();
  r.message = (f[5] || "").trim();
  if (f[0]?.trim()) r.extra.push(["NIP príjemcu", f[0].trim()]);
  const res = f.slice(6).map((s) => s.trim()).filter(Boolean);
  if (res.length) r.extra.push(["Rezervované polia", res.join(" | ")]);
  r.warnings.push("Poľský kód vždy znamená platbu v PLN. Ak faktúra znie na EUR, prepíš menu a sumu podľa faktúry.");
  return r;
}

// ---------- CH: Swiss QR-bill (SPC) ----------
function parseSwiss(t) {
  const L = t.split(/\r?\n/);
  if (L[0]?.trim() !== "SPC") return null;
  const r = blank("CH – Swiss QR-bill");
  r.iban = cleanIban(L[3]);
  r.name = (L[5] || "").trim();
  const addr = L[4] === "S" ? [`${L[6] || ""} ${L[7] || ""}`, `${L[8] || ""} ${L[9] || ""}`] : [L[6], L[7]];
  const a = [...addr, L[10]].map((s) => (s || "").trim()).filter(Boolean).join(", ");
  if (a) r.extra.push(["Adresa príjemcu", a]);
  r.amount = num(L[18]);
  r.currency = (L[19] || "CHF").trim() || "CHF";
  const refType = (L[27] || "").trim();
  r.reference = refType !== "NON" ? (L[28] || "").trim() : "";
  if (refType && refType !== "NON") r.extra.push(["Typ referencie", refType]);
  r.message = (L[29] || "").trim();
  if (L[31]?.trim()) r.extra.push(["Fakturačné údaje", L[31].trim()]);
  return r;
}

// ---------- SI: UPN QR ----------
function parseUpn(t) {
  const L = t.split(/\r?\n/);
  if (L[0]?.trim() !== "UPNQR") return null;
  const r = blank("SI – UPN QR");
  const cents = (L[8] || "").replace(/\D/g, "");
  r.amount = cents && +cents > 0 ? +cents / 100 : null;
  r.currency = "EUR";
  if (L[11]?.trim()) r.extra.push(["Kód účelu", L[11].trim()]);
  r.message = (L[12] || "").trim();
  const d = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec((L[13] || "").trim());
  r.dueDate = d ? `${d[3]}-${d[2]}-${d[1]}` : "";
  r.iban = cleanIban(L[14]);
  r.reference = (L[15] || "").replace(/\s/g, "");
  r.name = (L[16] || "").trim();
  const a = [L[17], L[18]].map((s) => (s || "").trim()).filter(Boolean).join(", ");
  if (a) r.extra.push(["Adresa príjemcu", a]);
  return r;
}

// ---------- HU: MNB QR (HCT) ----------
function parseHungary(t) {
  const L = t.split(/\r?\n/);
  if (!/^(HCT|RTP)$/.test(L[0]?.trim() || "")) return null;
  const r = blank("HU – MNB QR (azonnali fizetés)");
  r.bic = (L[3] || "").trim();
  r.name = (L[4] || "").trim();
  r.iban = cleanIban(L[5]);
  const amRaw = (L[6] || "").trim();
  const am = /^([A-Z]{3})(\d+)$/.exec(amRaw);
  r.currency = am ? am[1] : "HUF";
  r.amount = am && +am[2] > 0 ? +am[2] : null;
  if (amRaw && !am) r.warnings.push(`Sumu „${amRaw}“ v kóde neviem prečítať – doplň ju ručne.`);
  if (L[8]?.trim()) r.extra.push(["Kód účelu", L[8].trim()]);
  r.message = (L[9] || "").trim();
  if (L[12]?.trim()) r.extra.push(["Číslo faktúry", L[12].trim()]);
  if (L[0].trim() === "RTP") r.warnings.push("Toto je žiadosť o platbu (RTP).");
  return r;
}

// ---------- HR: HUB3 (PDF417 na slipe) ----------
function parseCroatia(t) {
  const L = t.split(/\r?\n/);
  if (L[0]?.trim() !== "HRVHUB30") return null;
  const r = blank("HR – HUB3 (2D kód na uplatnici)");
  r.currency = (L[1] || "EUR").trim();
  const cents = (L[2] || "").replace(/\D/g, "");
  r.amount = cents && +cents > 0 ? +cents / 100 : null;
  r.name = (L[6] || "").trim();
  const a = [L[7], L[8]].map((s) => (s || "").trim()).filter(Boolean).join(", ");
  if (a) r.extra.push(["Adresa príjemcu", a]);
  r.iban = cleanIban(L[9]);
  const model = (L[10] || "").trim(), ref = (L[11] || "").trim();
  r.reference = ref ? `${model} ${ref}`.trim() : "";
  if (L[12]?.trim()) r.extra.push(["Kód účelu", L[12].trim()]);
  r.message = (L[13] || "").trim();
  return r;
}

// ---------- Revolut / iné odkazy ----------
function parseLink(t) {
  let u;
  try { u = new URL(t); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const r = blank("Odkaz");
  r.link = u.href;
  if (/(^|\.)revolut\.(me|com)$/.test(u.hostname)) {
    r.format = "Revolut – platobný odkaz";
    r.warnings.push("Toto nie je bankový účet, ale Revolut odkaz. Otvor ho priamo v appke Revolut (alebo naskenuj fotoaparátom telefónu).");
    const m = /^\/([^/]+)\/?([\d.,]+)?/.exec(u.pathname);
    if (m) { r.name = "@" + m[1]; r.amount = num(m[2]); }
  } else {
    r.warnings.push("QR kód obsahuje iba webový odkaz, nie údaje platby.");
  }
  return r;
}

// ---------- Záchrana: v texte je aspoň IBAN ----------
// Dĺžky IBAN podľa krajiny (SWIFT IBAN registry) – aby sa „SK31 … 7541 na DE89 …“ nezlepilo do jedného.
const IBAN_LEN = { AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27 };
function findIbans(text) {
  const t = text.toUpperCase();
  const out = [];
  const re = /\b([A-Z]{2})\d{2}/g;
  let m;
  while ((m = re.exec(t))) {
    // znaky od začiatku kandidáta, medzery/pomlčky medzi skupinami preskočíme
    let chars = "";
    for (let i = m.index; i < t.length && chars.length < 34; i++) {
      const c = t[i];
      if (/[A-Z0-9]/.test(c)) chars += c;
      else if (!/[ \-]/.test(c)) break;
    }
    const lens = IBAN_LEN[m[1]] ? [IBAN_LEN[m[1]]] : Array.from({ length: 20 }, (_, i) => 34 - i);
    const hit = lens.map((n) => chars.slice(0, n)).find((c) => c.length >= 15 && ibanValid(c));
    if (hit) out.push(hit);
  }
  return out;
}

function parseLooseIban(t) {
  const valid = [...new Set(findIbans(t))];
  const iban = valid[0];
  if (!iban) return null;
  const r = blank("Neznámy formát – našiel sa IBAN");
  r.iban = iban;
  r.currency = "";
  r.message = "";
  r.warnings.push("Formát kódu nepoznám, vytiahol som z neho iba IBAN. Ostatné údaje doplň ručne.");
  if (valid.length > 1) r.warnings.push(`V texte je ${valid.length} rôznych IBANov (${valid.map(fmtIban).join(", ")}) – skontroluj, ktorý patrí príjemcovi.`);
  r.extra.push(["Pôvodný text", t.length > 300 ? t.slice(0, 300) + "…" : t]);
  return r;
}

const PARSERS = [parseSpayd, parseEpc, parseSwiss, parseUpn, parseHungary, parseCroatia, parsePoland, parseBySquare, parseLink, parseLooseIban];

const STR = ["iban", "bic", "name", "currency", "vs", "ss", "ks", "reference", "message", "dueDate", "link"];
// Riadiace znaky (nový riadok, tab…) z hodnoty poľa by v SEPA QR posunuli riadky a v texte pre Revolut
// vyrobili falošné riadky → všetko na jeden riadok.
const oneLine = (v) => String(v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s{2,}/g, " ").trim();

export function parsePayment(raw) {
  const t = String(raw || "").replace(/^﻿/, "").trim();
  if (!t) throw new Error("Prázdny kód.");
  for (const p of PARSERS) {
    fieldWarnings = [];
    const r = p(t);
    if (r) {
      r.raw = t;
      for (const k of STR) if (typeof r[k] === "string") r[k] = oneLine(r[k]);
      r.extra = r.extra.map(([k, v]) => [k, oneLine(v)]);
      r.iban = cleanIban(r.iban);
      r.bic = r.bic.toUpperCase().replace(/\s/g, "");
      if (r.bic && !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(r.bic)) { r.warnings.push(`BIC „${r.bic}“ nie je platný – vynechal som ho.`); r.bic = ""; }
      const derived = bicFromIban(r.iban);
      if (!r.bic && derived) { r.bic = derived; r.bicDerived = true; }
      r.warnings.unshift(...fieldWarnings);
      if (r.iban && !ibanValid(r.iban)) r.warnings.push("IBAN nesedí na kontrolný súčet – skontroluj ho podľa faktúry.");
      const loc = r.iban ? localAccount(r.iban) : null;
      r.localAccount = loc;
      return r;
    }
  }
  throw new Error("Tento kód nevyzerá ako platobný QR kód, ktorý poznám.");
}

// BIC podľa kódu banky v IBANe (zatiaľ ČR – zoznam ČNB). Niektoré slovenské banky ho pri
// zahraničnej SEPA platbe chcú mať vyplnený.
export function bicFromIban(iban) {
  const m = /^CZ\d{2}(\d{4})/.exec(cleanIban(iban));
  return (m && BIC_CZ[m[1]]) || "";
}

export const SUPPORTED = [
  ["SK", "PAY by square"],
  ["CZ", "QR Platba (SPAYD)"],
  ["PL", "kod QR – rekomendacja ZBP"],
  ["EÚ", "SEPA QR / EPC / GiroCode (DE, AT, NL, BE, FI…)"],
  ["CH", "Swiss QR-bill"],
  ["SI", "UPN QR"],
  ["HU", "MNB QR (HCT)"],
  ["HR", "HUB3 (PDF417 – ak ho prehliadač vie prečítať)"],
];
