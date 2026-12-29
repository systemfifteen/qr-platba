# QR platba

Odfoť alebo nahraj platobný QR kód z ktorejkoľvek krajiny a dostaneš:

- **PAY by square** pre appku slovenskej banky. Predvolene **verzia 1.0.0** – číta ju každá banka, 365.bank dokonca
  iba ju (test 2026-12-29: 1.1.0 ani 1.2.0 nerozpozná). Verzia 1.2.0 nesie meno príjemcu (povinné pre ňu od 10/2025),
  1.0.0 meno neprenáša – banka si ho pri overení príjemcu vypýta. 1.0.0 kóduje vlastný `src/paybysquare.js`
  (knižnica bysquare by pridala polia príjemcu). Pri českých účtoch sa BIC doplní podľa kódu banky
  (zoznam ČNB, `python3 tools/update_bic_cz.py`),
- **údaje pre Revolut** s tlačidlami na kopírovanie (IBAN, národné číslo účtu, kód banky, suma, referencia),
- **SEPA QR (EPC / GiroCode)** pre platby v EUR.

Beží na https://qr.system15.win (za SSO). Všetko sa spracúva v prehliadači, na server sa nič neposiela.

## Čo vie prečítať

| Krajina | Formát |
|---|---|
| SK | PAY by square |
| CZ | QR Platba (SPAYD) |
| PL | kod QR podľa rekomendacji ZBP (`NIP\|PL\|účet\|suma v grošoch\|príjemca\|titul\|…`) |
| EÚ | SEPA QR / EPC / GiroCode (DE, AT, NL, BE, FI…) |
| CH | Swiss QR-bill |
| SI | UPN QR |
| HU | MNB QR (HCT) |
| HR | HUB3 (PDF417; len ak ho prehliadač vie prečítať cez BarcodeDetector) |

Ostatné: Revolut odkaz (revolut.me) a v krajnom prípade akýkoľvek text, v ktorom je platný IBAN.

Vstup: živá kamera, fotka, **PDF faktúra** (pdf.js, prvých 6 strán), snímka obrazovky cez Ctrl+V, pretiahnutie súboru, vložený text.
Revolut zvonka neprevezme vyplnenú platbu ani bankový QR kód (okrem švajčiarskych QR faktúr), preto údaje kopíruješ.

## Vývoj

```bash
npm ci
npm test          # parsery + výstupy (node --test)
npm run build     # dist/
python3 -m http.server 8799 -d dist
uv run --with playwright --with qrcode --with pillow python test/e2e.py http://127.0.0.1:8799 /tmp/qr-e2e
```

E2E test vyrobí fotku s českým QR, PDF faktúru s poľským QR, vygenerovaný PAY by square znova naskenuje a skontroluje CSP.

## Nasadenie

Coolify (Docker Compose) na kocke, nginx bez root práv, read-only kontajner, prísna CSP, SSO cez `sso@file`.
Deploy: `~/bin/coolify-deploy <uuid>`.

## Knižnice

[bysquare](https://github.com/xseman/bysquare) (Apache-2.0), [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0),
[qrcode](https://github.com/soldair/node-qrcode) (MIT), [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0).
