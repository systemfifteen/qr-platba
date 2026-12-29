// Výstupy z jednotného modelu platby: PAY by square, SEPA (EPC) QR a text pre Revolut.
import { PaymentOptions } from "bysquare/pay";
import { encodePay, VERSIONS } from "./paybysquare.js";
import { cleanIban, fmtIban, ibanValid, localAccount } from "./formats.js";

// BIC nesie krajinu na 5.–6. znaku; nesúlad s IBAN býva po ručnej úprave jedného z nich
export function bicMismatch(iban, bic) {
  iban = cleanIban(iban);
  if (!bic || !/^[A-Z]{2}/.test(iban) || !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(bic)) return "";
  const ic = iban.slice(0, 2), bc = bic.slice(4, 6);
  return ic === bc ? "" : `BIC ${bic} je z inej krajiny (${bc}) ako IBAN (${ic}) – skontroluj ho, alebo ho vymaž.`;
}

// Symbol (VS/SS/KS) iba ak je to čisté číslo do max cifier. Inak "" a volajúci ho celý presunie do správy –
// nikdy z neho potichu nevyhadzujeme znaky.
const digits = (s, max) => {
  const d = String(s || "").replace(/\s/g, "");
  return new RegExp(`^\\d{1,${max}}$`).test(d) ? d : "";
};

// Chyba, pri ktorej má UI zvýrazniť konkrétne pole
export class FieldError extends Error {
  constructor(field, message) { super(message); this.field = field; }
}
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
// Predvolená je klasická 1.0.0: číta ju každá slovenská banka, 365.bank dokonca iba ju (12/2026).
// 1.2.0 nesie meno príjemcu (povinné od 10/2025), ale staršie appky ju nerozpoznajú.
export const DEFAULT_VERSION = "1.0.0";
export function toBySquare(p, { version = DEFAULT_VERSION } = {}) {
  if (!VERSIONS.includes(version)) version = DEFAULT_VERSION;
  const iban = cleanIban(p.iban);
  if (!ibanValid(iban)) throw new FieldError("iban", "Chýba platný IBAN.");
  if (!/^[A-Z]{3}$/.test(p.currency || "")) throw new FieldError("currency", "Chýba mena (napr. EUR).");
  // Vo verzii 1.2.0 je meno príjemcu povinné (overenie príjemcu od 10/2025).
  const name = cut(p.name, 70);
  if (!name && version === "1.2.0") throw new FieldError("name", "Verzia 1.2.0 vyžaduje meno príjemcu (majiteľa účtu) – doplň ho, alebo prepni na verziu 1.0.0.");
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
  pay.beneficiary = { name };
  const v = version;
  const qr = encodePay({ payments: [pay] }, v);
  if (v === "1.0.0" && name) notes.push(`Verzia 1.0.0 meno príjemcu neprenáša – ak ho banka pri overení príjemcu vypýta, zadaj „${name}“.`);
  const mm = bicMismatch(iban, pay.bankAccounts[0].bic);
  if (mm) notes.push(mm);
  if (spill.length) notes.push(`Do správy pre príjemcu som presunul: ${spill.join(", ")} (nie je to číslo, ktoré by sa zmestilo do poľa symbolu).`);
  if (p.currency !== "EUR") notes.push(`Mena ${p.currency}: nie každá slovenská banka ju z QR prevezme – niektoré ju odmietnu alebo spravia zahraničnú platbu s poplatkom.`);
  return { qr, notes, version: v };
}

// ---------- SEPA QR (EPC, GiroCode) ----------
export function toEpc(p) {
  const iban = cleanIban(p.iban);
  if (!ibanValid(iban)) throw new FieldError("iban", "Chýba platný IBAN.");
  if (p.currency !== "EUR") throw new FieldError("currency", "SEPA QR je iba pre platby v EUR.");
  if (!p.name) throw new FieldError("name", "SEPA QR potrebuje meno príjemcu.");
  const bic = /^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(p.bic || "") ? p.bic : "";
  const notes = [];
  const mm = bicMismatch(iban, bic);
  if (mm) notes.push(mm);
  const rf = /^RF\d{2}[A-Z0-9]{1,21}$/.test(String(p.reference || "").replace(/\s/g, "")) ? String(p.reference).replace(/\s/g, "") : "";
  const text = cut(rf ? composeNote({ ...p, reference: "" }, { withSymbols: true }) : composeNote(p, { withSymbols: true }), 140);
  if (rf && text) notes.push(`SEPA QR unesie popri referencii ${rf} len ju – správa „${cut(text, 60)}“ sa do kódu nedostane.`);
  const lines = ["BCD", "002", "1", "SCT", bic, cut(p.name, 70), iban, p.amount ? "EUR" + fmtAmount(p.amount) : "", "", rf, rf ? "" : text];
  return { qr: lines.join("\n").replace(/\n+$/, ""), notes };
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
