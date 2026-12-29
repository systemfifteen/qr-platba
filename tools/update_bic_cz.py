#!/usr/bin/env python3
"""Stiahne zoznam kódov bánk z ČNB a prepíše src/bic-cz.js (kód banky → BIC)."""
import csv, io, json, datetime, urllib.request
URL = "https://www.cnb.cz/cs/platebni-styk/.galleries/ucty_kody_bank/download/kody_bank_CR.csv"
raw = urllib.request.urlopen(URL, timeout=30).read().decode("utf-8-sig")
rows = list(csv.reader(io.StringIO(raw), delimiter=";"))[1:]
m = {r[0].strip(): r[2].strip() for r in rows if len(r) > 2 and r[2].strip() and len(r[0].strip()) == 4}
assert m.get("2010") == "FIOBCZPP" and len(m) > 20, "neočakávaný formát CSV z ČNB"
js = "// Kódy bánk ČR → BIC (SWIFT). Zdroj: ČNB, kody_bank_CR.csv, stiahnuté %s.\n// Aktualizácia: python3 tools/update_bic_cz.py\nexport const BIC_CZ = %s;\n" % (
    datetime.date.today().isoformat(), json.dumps(m, sort_keys=True))
open("src/bic-cz.js", "w").write(js)
print(f"{len(m)} bánk zapísaných do src/bic-cz.js")
