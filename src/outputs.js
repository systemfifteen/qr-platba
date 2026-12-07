// Výstupy z jednotného modelu platby: PAY by square, SEPA (EPC) QR a text pre Revolut.
import { encode, PaymentOptions } from "bysquare/pay";
import { Version } from "bysquare";
import { cleanIban, fmtIban, ibanValid, localAccount } from "./formats.js";

const digits = (s, max) => {
  const d = String(s || "").replace(/\D/g, "");
  return d && d.length <= max ? d : "";
};
const cut = (s, n) => {
  s = String(s || "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};
const fmtAmount = (a) => (a == null ? "" : a.toFixed(2));

// Správa do banky: pôvodná správa + symboly, ktoré cieľový formát nemá ako pole
export function composeNote(p, { withSymbols = false } = {}) {
  const parts = [];
  if (withSymbols) {
    if (p.vs) parts.push(`VS ${p.vs}`);
    if (p.ss) parts.push(`SS ${p.ss}`);
    if (p.ks) parts.push(`KS ${p.ks}`);
    if (p.reference) parts.push(p.reference);
  }
  if (p.message) parts.push(p.message);
  return parts.join(" ").trim();
}

// ---------- PAY by square ----------
export function toBySquare(p, { version = "1.2.0" } = {}) {
  const iban = cleanIban(p.iban);
  if (!ibanValid(iban)) throw new Error("Chýba platný IBAN.");
  if (!/^[A-Z]{3}$/.test(p.currency || "")) throw new Error("Chýba mena (napr. EUR).");
  const notes = [];
  const vs = digits(p.vs, 10), ss = digits(p.ss, 10), ks = digits(p.ks, 4);
  // symbol, ktorý sa nezmestí do poľa, presunieme do správy
  const spill = [];
  if (p.vs && !vs) spill.push(`VS ${p.vs}`);
  if (p.ss && !ss) spill.push(`SS ${p.ss}`);
  if (p.ks && !ks) spill.push(`KS ${p.ks}`);
  let ref = String(p.reference || "").replace(/\s+/g, " ").trim();
  if (ref.length > 35) { spill.push(ref); ref = ""; }
  const note = cut([...spill, p.message].filter(Boolean).join(" "), 140);
  const pay = {
    type: PaymentOptions.PaymentOrder,
    currencyCode: p.currency,
    bankAccounts: [{ iban, ...(/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(p.bic || "") ? { bic: p.bic } : {}) }],
  };
  if (p.amount != null && p.amount > 0) pay.amount = Math.round(p.amount * 100) / 100;
  if (vs) pay.variableSymbol = vs;
  if (ss) pay.specificSymbol = ss;
  if (ks) pay.constantSymbol = ks;
  if (ref) pay.originatorsReferenceInformation = ref;
  if (note) pay.paymentNote = note;
  if (p.dueDate) pay.paymentDueDate = p.dueDate.replace(/-/g, "");
  let v = version;
  const name = cut(p.name, 70);
  if (name) pay.beneficiary = { name };
  else if (v === "1.2.0") { v = "1.1.0"; notes.push("Bez mena príjemcu – kód je vo verzii 1.1.0."); }
  if (!pay.beneficiary) pay.beneficiary = { name: "" };
  const qr = encode({ payments: [pay] }, { version: Version[v], validate: v === "1.2.0" });
  if (p.currency !== "EUR") notes.push(`Mena ${p.currency}: nie každá slovenská banka ju z QR prevezme – niektoré ju odmietnu alebo spravia zahraničnú platbu s poplatkom.`);
  return { qr, notes, version: v };
}

// ---------- SEPA QR (EPC, GiroCode) ----------
export function toEpc(p) {
  const iban = cleanIban(p.iban);
  if (!ibanValid(iban)) throw new Error("Chýba platný IBAN.");
  if (p.currency !== "EUR") throw new Error("SEPA QR je iba pre platby v EUR.");
  if (!p.name) throw new Error("SEPA QR potrebuje meno príjemcu.");
  const rf = /^RF\d{2}[A-Z0-9]{1,21}$/.test(String(p.reference || "").replace(/\s/g, "")) ? String(p.reference).replace(/\s/g, "") : "";
  const text = cut(rf ? composeNote({ ...p, reference: "" }, { withSymbols: true }) : composeNote(p, { withSymbols: true }), 140);
  const lines = ["BCD", "002", "1", "SCT", p.bic || "", cut(p.name, 70), iban, p.amount ? "EUR" + fmtAmount(p.amount) : "", "", rf, rf ? "" : text];
  return { qr: lines.join("\n").replace(/\n+$/, "") };
}

// ---------- Text pre Revolut ----------
export function revolutFields(p) {
  const loc = localAccount(p.iban);
  const f = [];
  if (p.name) f.push(["Príjemca", p.name]);
  if (p.iban) f.push(["IBAN", fmtIban(p.iban), cleanIban(p.iban)]);
  if (loc && loc.bank && /^(CZ|SK)/.test(cleanIban(p.iban))) {
    f.push([loc.label.replace("Číslo účtu", "Číslo účtu (bez kódu banky)"), loc.account]);
    f.push(["Kód banky", loc.bank]);
  } else if (loc) f.push([loc.label, loc.value, loc.account]);
  if (p.bic) f.push(["BIC / SWIFT", p.bic]);
  if (p.amount) f.push(["Suma", `${fmtAmount(p.amount)} ${p.currency}`, fmtAmount(p.amount)]);
  const ref = composeNote(p, { withSymbols: true });
  if (ref) f.push(["Referencia (poznámka)", ref]);
  return f;
}
export function revolutText(p) {
  return revolutFields(p).map(([k, v]) => `${k}: ${v}`).join("\n");
}
