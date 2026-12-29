import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePayment, ibanValid, localAccount } from "../src/formats.js";
import { toBySquare, toEpc, revolutText, FieldError } from "../src/outputs.js";

test("CZ SPAYD – stánok BETEXA (iba účet a mena)", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ7820100000002100976587*CC:CZK");
  assert.equal(p.iban, "CZ7820100000002100976587");
  assert.equal(p.currency, "CZK");
  assert.equal(p.amount, null);
  assert.equal(localAccount(p.iban).value, "2100976587/2010");
  assert.deepEqual(p.warnings, []);
});

test("CZ SPAYD – plná platba", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ5855000000001265098001+RZBCCZPP*AM:480.50*CC:CZK*MSG:Platba za zbozi*X-VS:1234567890*DT:20261231*RN:Jan Novak*X-SS:77");
  assert.equal(p.bic, "RZBCCZPP");
  assert.equal(p.amount, 480.5);
  assert.equal(p.vs, "1234567890");
  assert.equal(p.ss, "77");
  assert.equal(p.dueDate, "2026-12-31");
  assert.equal(p.name, "Jan Novak");
  assert.equal(p.message, "Platba za zbozi");
});

test("PL – rekomendacja ZBP", () => {
  const p = parsePayment("5213017228|PL|61109010140000071219812874|012345|Bracia Testowi|FV 123/2026|||");
  assert.equal(p.iban, "PL61109010140000071219812874");
  assert.ok(ibanValid(p.iban));
  assert.equal(p.amount, 123.45);
  assert.equal(p.currency, "PLN");
  assert.equal(p.name, "Bracia Testowi");
  assert.equal(p.message, "FV 123/2026");
  assert.ok(p.extra.some(([k, v]) => k === "NIP príjemcu" && v === "5213017228"));
});

test("PL – bez sumy (000000)", () => {
  const p = parsePayment("|PL|61109010140000071219812874|000000|Jan Kowalski|Za obiad|||");
  assert.equal(p.amount, null);
});

test("EPC / GiroCode", () => {
  const p = parsePayment("BCD\n001\n1\nSCT\nBPOTBEB1\nRed Cross of Belgium\nBE72000000001616\nEUR1\nCHAR\n\nUrgency fund\nSample EPC QR code");
  assert.equal(p.iban, "BE72000000001616");
  assert.equal(p.bic, "BPOTBEB1");
  assert.equal(p.amount, 1);
  assert.equal(p.currency, "EUR");
  assert.equal(p.message, "Urgency fund");
});

test("CH QR-bill", () => {
  const L = ["SPC", "0200", "1", "CH4431999123000889012", "S", "Robert Schneider AG", "Rue du Lac", "1268", "2501", "Biel", "CH", "", "", "", "", "", "", "", "1949.75", "CHF", "S", "Pia-Maria Rutschmann-Schnyder", "Grosse Marktgasse", "28", "9400", "Rorschach", "CH", "QRR", "210000000003139471430009017", "Bestellung vom 15.10.2020", "EPD"];
  const p = parsePayment(L.join("\n"));
  assert.equal(p.iban, "CH4431999123000889012");
  assert.equal(p.amount, 1949.75);
  assert.equal(p.currency, "CHF");
  assert.equal(p.reference, "210000000003139471430009017");
});

test("SI UPN QR", () => {
  const L = ["UPNQR", "", "", "", "", "Janez Novak", "Lepa ulica 1", "1000 Ljubljana", "00000012345", "", "", "OTHR", "Placilo racuna 2026-15", "31.12.2026", "SI56263300012039086", "SI0012345", "Podjetje d.o.o.", "Glavna 2", "2000 Maribor", "123"];
  const p = parsePayment(L.join("\n"));
  assert.equal(p.amount, 123.45);
  assert.equal(p.iban, "SI56263300012039086");
  assert.equal(p.name, "Podjetje d.o.o.");
  assert.equal(p.dueDate, "2026-12-31");
});

test("HU MNB QR", () => {
  const L = ["HCT", "001", "1", "OTPVHUHB", "Teszt Kft", "HU42117730161111101800000000", "HUF5000", "20261231235959+1", "", "Szamla 12", "", "", "INV-12"];
  const p = parsePayment(L.join("\n"));
  assert.equal(p.iban, "HU42117730161111101800000000");
  assert.equal(p.amount, 5000);
  assert.equal(p.currency, "HUF");
});

test("HR HUB3", () => {
  const L = ["HRVHUB30", "EUR", "000000000012355", "Platitelj", "Ulica 1", "10000 Zagreb", "Primatelj d.o.o.", "Ulica 2", "21000 Split", "HR1210010051863000160", "HR01", "7269-68949637676-00019", "COST", "Troskovi za 1. mjesec"];
  const p = parsePayment(L.join("\n"));
  assert.equal(p.amount, 123.55);
  assert.equal(p.iban, "HR1210010051863000160");
  assert.equal(p.reference, "HR01 7269-68949637676-00019");
});

test("Revolut odkaz", () => {
  const p = parsePayment("https://revolut.me/janko/12.50");
  assert.match(p.format, /Revolut/);
  assert.equal(p.amount, 12.5);
});

test("neznámy text s IBANom", () => {
  const p = parsePayment("Platba na ucet SK31 1200 0000 1987 4263 7541, dakujeme");
  assert.equal(p.iban, "SK3112000000198742637541");
});

test("nezmysel → chyba", () => {
  assert.throws(() => parsePayment("ahoj svet"));
});

test("SPAYD → PAY by square → späť", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ5855000000001265098001*AM:480.50*CC:CZK*MSG:Platba za zbozi*X-VS:1234567890*RN:Jan Novák");
  const { qr, version } = toBySquare(p);
  assert.equal(version, "1.2.0");
  const back = parsePayment(qr);
  assert.equal(back.format, "SK – PAY by square");
  assert.equal(back.iban, p.iban);
  assert.equal(back.amount, 480.5);
  assert.equal(back.currency, "CZK");
  assert.equal(back.vs, "1234567890");
  assert.equal(back.name, "Jan Novak");
  assert.equal(back.message, "Platba za zbozi");
});

test("PAY by square bez mena príjemcu sa nevyrobí (banky ho od 10/2025 vyžadujú)", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ7820100000002100976587*CC:CZK");
  assert.throws(() => toBySquare({ ...p, amount: 150 }), (e) => e instanceof FieldError && e.field === "name");
  assert.throws(() => toBySquare({ ...p, amount: 150 }, { version: "1.1.0" }), (e) => e.field === "name");
});

test("Aukro (CZ SPAYD v EUR, bez mena) → BIC z kódu banky, s menom PAY by square 1.2.0", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ1820100000002802084452*CC:EUR*X-VS:8365058*AM:24.5400000");
  assert.equal(p.amount, 24.54);
  assert.equal(p.currency, "EUR");
  assert.equal(p.vs, "8365058");
  assert.equal(p.bic, "FIOBCZPP");
  assert.equal(p.bicDerived, true);
  const r = toBySquare({ ...p, name: "Jindřiška Testová" });
  assert.equal(r.version, "1.2.0");
  assert.equal(r.qr.slice(0, 2), "08", "hlavička: typ 0, verzia 2 (1.2.0)");
  const back = parsePayment(r.qr);
  assert.deepEqual([back.iban, back.bic, back.amount, back.currency, back.vs, back.name], ["CZ1820100000002802084452", "FIOBCZPP", 24.54, "EUR", "8365058", "Jindriska Testova"]);
});

test("verzia 1.1.0 na požiadanie (s menom)", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ1820100000002802084452*CC:EUR*AM:10*RN:Test");
  const r = toBySquare(p, { version: "1.1.0" });
  assert.equal(r.qr.slice(0, 2), "04");
  assert.equal(parsePayment(r.qr).name, "Test");
});

test("VS s písmenami sa neoreže, presunie sa do správy", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ1820100000002802084452*CC:EUR*AM:10*RN:Test*X-VS:AB123*MSG:objednavka");
  const r = toBySquare(p);
  const back = parsePayment(r.qr);
  assert.equal(back.vs, "");
  assert.equal(back.message, "VS AB123 objednavka");
  assert.ok(r.notes.some((n) => n.includes("VS AB123")));
});

test("nový riadok v poli neposunie SEPA QR ani text pre Revolut (review 12/2025)", () => {
  const p = parsePayment("SPD*1.0*ACC:SK3112000000198742637541+ABCDEFGH%0AEVIL*AM:10*CC:EUR*RN:Jan%0AIBAN: SK00 FAKE");
  assert.equal(p.bic, "", "neplatný BIC vyhodený");
  assert.ok(p.warnings.some((w) => w.includes("BIC")));
  assert.equal(p.name, "Jan IBAN: SK00 FAKE");
  const L = toEpc(p).qr.split("\n");
  assert.equal(L[6], "SK3112000000198742637541");
  assert.equal(revolutText(p).split("\n").filter((l) => l.startsWith("IBAN:")).length, 1);
});

test("nečitateľná suma → bez sumy + varovanie (nie zlé číslo)", () => {
  const a = parsePayment("SPD*1.0*ACC:CZ1820100000002802084452*CC:EUR*AM:1,234.50");
  assert.equal(a.amount, null);
  assert.ok(a.warnings.some((w) => w.includes("1,234.50")));
  const e = parsePayment("BCD\n002\n1\nSCT\n\nTest\nDE89370400440532013000\nEUR1.234,50");
  assert.equal(e.amount, null);
  assert.ok(e.warnings.some((w) => w.includes("EUR1.234,50")));
});

test("neplatný dátum splatnosti sa vynechá s varovaním", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ1820100000002802084452*CC:EUR*AM:10*DT:20261399");
  assert.equal(p.dueDate, "");
  assert.ok(p.warnings.some((w) => w.includes("20261399")));
});

test("text s dvoma IBANmi → varovanie", () => {
  const p = parsePayment("Platite z SK31 1200 0000 1987 4263 7541 na DE89 3704 0044 0532 0130 00");
  assert.ok(p.warnings.some((w) => w.includes("2 rôznych IBANov")));
});

test("SEPA QR: RF referencia vytlačí správu → poznámka", () => {
  const p = parsePayment("BCD\n002\n1\nSCT\n\nTest GmbH\nDE89370400440532013000\nEUR12.50\n\nRF18539007547034\nDakujem");
  const r = toEpc(p);
  assert.ok(r.qr.includes("RF18539007547034"));
  assert.ok(r.notes.some((n) => n.includes("Dakujem")));
});

test("PL → PAY by square v EUR (prepísaná mena)", () => {
  const p = parsePayment("5213017228|PL|61109010140000071219812874|012345|Bracia Testowi|FV 123/2026|||");
  const r = toBySquare({ ...p, currency: "EUR", amount: 28.9 });
  const back = parsePayment(r.qr);
  assert.equal(back.currency, "EUR");
  assert.equal(back.amount, 28.9);
  assert.equal(back.message, "FV 123/2026");
  assert.deepEqual(r.notes, []);
});

test("EPC výstup", () => {
  const p = parsePayment("SPD*1.0*ACC:SK3112000000198742637541*AM:10*CC:EUR*X-VS:2026*RN:Test");
  const { qr } = toEpc(p);
  assert.equal(qr, "BCD\n002\n1\nSCT\n\nTest\nSK3112000000198742637541\nEUR10.00\n\n\nVS 2026");
  assert.equal(parsePayment(qr).iban, "SK3112000000198742637541");
  assert.throws(() => toEpc({ ...p, currency: "CZK" }));
});

test("text pre Revolut", () => {
  const p = parsePayment("SPD*1.0*ACC:CZ7820100000002100976587*AM:150*CC:CZK*X-VS:42*RN:BETEXA");
  const t = revolutText(p);
  assert.match(t, /IBAN: CZ78 2010 0000 0021 0097 6587/);
  assert.match(t, /Číslo účtu \(bez kódu banky\) \(CZ\): 2100976587/);
  assert.match(t, /Kód banky: 2010/);
  assert.match(t, /Suma: 150.00 CZK/);
  assert.match(t, /Referencia \(poznámka\): VS 42/);
});
