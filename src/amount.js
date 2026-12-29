// Ručne zadaná suma → číslo. Pravidlo: buď je zápis jednoznačný, alebo NaN (a appka nevyrobí nič).
// Nikdy neodstraňujeme oddeľovače naslepo – „24,5400000“ nesmie byť 245 400 000 (review Hermes 12/2026).
//
//   1234 · 1234,5 · 1234,56 · 1234.56          → bežné desatinné
//   1 234,56 · 1.234,56 · 1,234.56             → tisíce + desatinná časť
//   1.234.567 · 1 234 567                       → viac tisícových skupín bez desatín = celé číslo
//   24,5400000                                  → nuly navyše za 2. desatinným miestom sú v poriadku
//   1,234 · 1.234 · 24,540                      → NaN (tisíce, alebo tri desatinné miesta?)
//   0,001 · 1,2,3 · abc                         → NaN
const MAX = 999999999.99;

function decimals(intPart, dec) {
  if (dec.length === 3) return NaN;                        // nejednoznačné (tisícová skupina?)
  if (dec.length > 2 && /[^0]/.test(dec.slice(2))) return NaN; // viac ako 2 platné desatinné miesta
  return Number(`${intPart}.${dec.slice(0, 2) || "0"}`);
}

export function parseAmount(input) {
  let s = String(input ?? "").trim().replace(/\u00a0|\u202f/g, " ");
  if (!s) return null;
  // medzery smú byť len medzi tisícovými skupinami
  if (/\s/.test(s)) {
    if (!/^\d{1,3}( \d{3})+([.,]\d+)?$/.test(s)) return NaN;
    s = s.replace(/ /g, "");
  }
  let m, n;
  if (/^\d+$/.test(s)) n = Number(s);
  else if ((m = /^(\d+)[.,](\d+)$/.exec(s))) n = decimals(m[1], m[2]);
  else if ((m = /^(\d{1,3}(?:\.\d{3})+),(\d+)$/.exec(s))) n = decimals(m[1].replace(/\./g, ""), m[2]);
  else if ((m = /^(\d{1,3}(?:,\d{3})+)\.(\d+)$/.exec(s))) n = decimals(m[1].replace(/,/g, ""), m[2]);
  else if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(s)) n = Number(s.replace(/\./g, ""));
  else if (/^\d{1,3}(?:,\d{3}){2,}$/.test(s)) n = Number(s.replace(/,/g, ""));
  else return NaN;
  if (!Number.isFinite(n) || n <= 0 || n > MAX) return NaN;
  return Math.round(n * 100) / 100;
}
