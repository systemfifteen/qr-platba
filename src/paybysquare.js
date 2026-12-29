// PAY by square kódovanie s voľbou verzie, vrátane klasickej 1.0.0.
//
// Prečo nie priamo bysquare.encode: knižnica vždy zapíše aj polia mena a adresy príjemcu
// (zavedené vo verzii 1.1.0), aj keď v hlavičke uvedie 1.0.0. 365.bank (12/2026) číta iba
// kódy 1.0.0 – s hlavičkou 1.1.0/1.2.0 kód vôbec nerozpozná (test A–G 2026-12-29).
// Serializáciu polí a validáciu preto berieme z knižnice, ale pri 1.0.0 polia príjemcu
// vynecháme a zvyšok (CRC32, LZMA, hlavička, base32hex) robíme tu podľa špecifikácie.
import { serialize, removeDiacritics, validateDataModel } from "bysquare/pay";
import { Version } from "bysquare";
import * as lzma1 from "lzma1";

const B32 = "0123456789ABCDEFGHIJKLMNOPQRSTUV";
const LZMA_HEADER = 13; // .lzma hlavička (props, slovník, veľkosť) – do QR nepatrí

function crc32(bytes) {
  let c = ~0;
  for (const b of bytes) c = (c >>> 8) ^ lzma1.CRC32_TABLE[(c ^ b) & 0xff];
  return ~c >>> 0;
}

function base32hex(bytes) {
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  bits = bits.padEnd(Math.ceil(bits.length / 5) * 5, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}

export const VERSIONS = ["1.0.0", "1.1.0", "1.2.0"];

/** Zakóduje DataModel s jednou platbou do reťazca PAY by square v danej verzii. */
export function encodePay(model, version = "1.0.0") {
  if (!VERSIONS.includes(version)) throw new Error(`Neznáma verzia PAY by square: ${version}`);
  if (model.payments.length !== 1) throw new Error("Podporovaná je presne jedna platba.");
  const m = structuredClone(model);
  removeDiacritics(m); // banky čítajú bez diakritiky; knižnica to robí rovnako (deburr)
  validateDataModel(m, Version[version]);
  let fields = serialize(m).split("\t");
  // posledné 3 polia jednej platby = meno, ulica, mesto príjemcu (od 1.1.0)
  if (version === "1.0.0") fields = fields.slice(0, -3);
  const payload = new TextEncoder().encode(fields.join("\t"));
  const data = new Uint8Array(4 + payload.length);
  new DataView(data.buffer).setUint32(0, crc32(payload), true);
  data.set(payload, 4);
  if (data.length > 0xffff) throw new Error("Údaje sú na PAY by square príliš dlhé.");
  const body = lzma1.compress(data).subarray(LZMA_HEADER);
  const out = new Uint8Array(4 + body.length);
  out[0] = Version[version] & 0x0f; // typ 0 (PAY) << 4 | verzia
  out[1] = 0x00;                    // typ dokumentu 0, rezervované
  new DataView(out.buffer).setUint16(2, data.length, true);
  out.set(body, 4);
  return base32hex(out);
}
