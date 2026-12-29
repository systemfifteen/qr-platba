"""E2E test v reálnom Chromiu.

    uv run --with playwright --with qrcode --with pillow python test/e2e.py http://127.0.0.1:8799 out

Overí: načítanie bez chýb (aj CSP, ak ju server posiela), fotka s českým QR, PDF faktúra s poľským QR,
PAY by square späť cez obrázok (vygenerovaný kód sa znova naskenuje a musí sedieť), Revolut polia, mobilné rozloženie.
"""
import sys, pathlib, math
import qrcode
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import sync_playwright, expect

base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8799"
out = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "out"); out.mkdir(exist_ok=True)
problems, fails = [], []

def check(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg)
    if not cond: fails.append(msg)

def qr_img(text, box=10):
    return qrcode.make(text, box_size=box, border=4).convert("RGB")

# --- testovacie súbory ---
# 1) „fotka“ stánku: QR na papieri, natočený, rozmazaný, v rohu veľkej fotky
photo = Image.new("RGB", (3000, 4000), (186, 170, 150))
paper = Image.new("RGB", (1500, 2000), (246, 246, 242))
d = ImageDraw.Draw(paper); d.text((520, 300), "QR PLATBA", fill=(40, 40, 40))
paper.paste(qr_img("SPD*1.0*ACC:CZ7820100000002100976587*CC:CZK", 14).resize((700, 700)), (400, 650))
paper = paper.rotate(7, expand=True, fillcolor=(186, 170, 150)).filter(ImageFilter.GaussianBlur(1.6))
photo.paste(paper, (900, 1300))
photo.save(out / "stanok.jpg", quality=78)

# 2) PDF faktúra: A4, malý QR v pravom dolnom rohu
page = Image.new("RGB", (2480, 3508), "white")
d = ImageDraw.Draw(page)
for i in range(40): d.line((200, 300 + i * 60, 2280, 300 + i * 60), fill=(220, 220, 220), width=3)
d.text((200, 200), "FAKTURA VAT FV 123/2026 - Bracia Testowi", fill="black")
pl = "5213017228|PL|61109010140000071219812874|012345|Bracia Testowi|FV 123/2026|||"
page.paste(qr_img(pl, 8).resize((300, 300)), (2000, 3050))
page.save(out / "faktura.pdf", resolution=300)

with sync_playwright() as p:
    import os
    b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None)
    ctx = b.new_context(viewport={"width": 1280, "height": 1000}, permissions=["clipboard-read", "clipboard-write"])
    pg = ctx.new_page()
    pg.on("console", lambda m: problems.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    pg.on("pageerror", lambda e: problems.append(f"pageerror: {e}"))
    pg.on("requestfailed", lambda r: problems.append(f"requestfailed: {r.url} {r.failure}"))
    ext = []
    pg.on("request", lambda r: ext.append(r.url) if not r.url.startswith(base) and not r.url.startswith(("data:", "blob:")) else None)
    pg.add_init_script("document.addEventListener('securitypolicyviolation', e => console.error('CSP VIOLATION: ' + e.violatedDirective + ' ' + e.blockedURI));")
    r = pg.goto(base + "/")
    check(r.status == 200, f"stránka 200 ({r.status})")
    print("CSP:", r.headers.get("content-security-policy", "(žiadna)")[:90])
    pg.screenshot(path=str(out / "1-prazdna.png"))

    # --- fotka stánku ---
    pg.set_input_files("#file", str(out / "stanok.jpg"))
    expect(pg.locator("#fmt")).not_to_be_empty(timeout=20000)
    check("CZ" in pg.inner_text("#fmt"), "fotka → CZ SPAYD: " + pg.inner_text("#fmt"))
    check(pg.input_value("#f-iban") == "CZ78 2010 0000 0021 0097 6587", "IBAN z fotky")
    check(pg.input_value("#sqVer") == "1.0.0", "predvolená verzia 1.0.0")
    expect(pg.locator("#sq svg")).to_have_count(1, timeout=5000)
    check(True, "1.0.0 sa vyrobí aj bez mena príjemcu")
    pg.select_option("#sqVer", "1.2.0")
    expect(pg.locator("#sq .err")).to_contain_text("meno príjemcu", timeout=5000)
    check(pg.locator("#sq svg").count() == 0, "1.2.0 bez mena príjemcu sa nevyrobí")
    pg.fill("#f-amount", "150")
    pg.fill("#f-name", "BETEXA")
    pg.wait_for_timeout(500)
    check(pg.locator("#sq svg").count() == 1, "PAY by square vykreslený")
    pg.screenshot(path=str(out / "2-stanok.png"), full_page=True)
    # vygenerovaný PAY by square znova naskenuj (screenshot → upload)
    pg.locator("#sq svg").screenshot(path=str(out / "paybysquare.png"))
    pg.click("#t-rv")
    rv = pg.inner_text("#rv")
    check("2100976587" in rv and "Kód banky" in rv and "150.00 CZK" in rv, "Revolut polia (účet, kód banky, suma)")
    pg.click('#rv button[data-copy]')
    pg.screenshot(path=str(out / "3-revolut.png"), full_page=True)
    pg.set_input_files("#file", str(out / "paybysquare.png"))
    expect(pg.locator("#fmt")).to_contain_text("PAY by square", timeout=20000)
    check(pg.input_value("#f-amount") == "150,00" and pg.input_value("#f-currency") == "CZK" and pg.input_value("#f-name") == "BETEXA", "PAY by square späť cez obrázok: suma, mena, meno sedia")

    pg.click("#t-sq")
    pg.select_option("#sqVer", "1.0.0")
    # --- PDF faktúra ---
    pg.set_input_files("#file", str(out / "faktura.pdf"))
    expect(pg.locator("#fmt")).to_contain_text("PL –", timeout=40000)
    check(pg.input_value("#f-amount") == "123,45" and pg.input_value("#f-currency") == "PLN", "PDF faktúra → PL, 123,45 PLN")
    check("PLN" in pg.inner_text("#warn"), "varovanie o PLN")
    pg.click("#t-sq")
    pg.fill("#f-currency", "EUR"); pg.fill("#f-amount", "28,90")
    pg.wait_for_timeout(500)
    check("28,90 EUR" in pg.inner_text("#sq"), "prepnutie na EUR v PAY by square")
    pg.click("#t-epc")
    check(pg.locator("#epc svg").count() == 1, "SEPA QR pre EUR")
    pg.screenshot(path=str(out / "4-faktura.png"), full_page=True)

    # --- Aukro (CZ SPAYD v EUR bez mena) ---
    pg.click("summary")
    pg.fill("#raw", "SPD*1.0*ACC:CZ1820100000002802084452*CC:EUR*X-VS:8365058*AM:24.5400000")
    pg.click("#parseBtn")
    pg.click("#t-sq")
    expect(pg.locator("#sqCheck")).to_contain_text("24.54 EUR", timeout=5000)
    check("FIOBCZPP" in pg.inner_text("#extra"), "Aukro: BIC doplnený z kódu banky")
    check("VS 8365058" in pg.inner_text("#sqCheck"), "Aukro: kontrolný riadok (suma, VS) vo verzii 1.0.0")
    pg.fill("#f-amount", "24,5400000")
    expect(pg.locator("#sqCheck")).to_contain_text("24.54 EUR", timeout=5000)
    check("245400000" not in pg.inner_text("#sqCheck"), "ručná suma 24,5400000 = 24,54 (nie 245 400 000)")
    for bad in ["1.234", "1,234", "0,001"]:
        pg.fill("#f-amount", bad)
        expect(pg.locator("#sq .err")).to_contain_text("Sume nerozumiem", timeout=5000)
        check(pg.locator("#sq svg").count() == 0 and pg.locator("#rv button[data-copy]").count() == 0, f"nejasná suma {bad} → žiadny QR ani text na kopírovanie")
    # „Kopírovať všetko“ pri neplatnej sume nič neskopíruje, po oprave skopíruje text so sumou
    pg.click("#t-rv")
    pg.evaluate("navigator.clipboard.writeText('SENTINEL')")
    pg.fill("#f-amount", "1,234")
    expect(pg.locator("#rvAll")).to_be_disabled(timeout=5000)
    pg.locator("#rvAll").dispatch_event("click")
    pg.wait_for_timeout(300)
    check(pg.evaluate("navigator.clipboard.readText()") == "SENTINEL", "neplatná suma → Kopírovať všetko nič nezapíše")
    pg.fill("#f-amount", "24,54")
    expect(pg.locator("#rvAll")).to_be_enabled(timeout=5000)
    pg.click("#rvAll")
    pg.wait_for_timeout(300)
    clip = pg.evaluate("navigator.clipboard.readText()")
    check("Suma: 24.54 EUR" in clip and "CZ18 2010" in clip, "opravená suma → text so sumou")
    pg.fill("#f-amount", "1,234")
    pg.wait_for_timeout(50)
    check(pg.locator("#rvAll").is_disabled(), "tlačidlo sa vypne hneď pri písaní (pred oneskorením)")
    pg.fill("#f-amount", "24,54")
    pg.click("#t-sq")
    pg.fill("#f-iban", "DE89370400440532013000")
    expect(pg.locator("#sqCheck")).to_contain_text("DE89", timeout=5000)
    check(pg.input_value("#f-bic") == "" and "FIOBCZPP" not in pg.inner_text("#extra"), "zmena IBAN → automatický BIC sa vymaže")
    pg.screenshot(path=str(out / "4b-aukro.png"), full_page=True)

    # --- vloženie textu, história ---
    pg.fill("#raw", "BCD\n002\n1\nSCT\n\nTest GmbH\nDE89370400440532013000\nEUR12.5\n\n\nRechnung 7")
    pg.click("#parseBtn")
    check(pg.input_value("#f-amount") == "12,50" and "EPC" in pg.inner_text("#fmt"), "vložený EPC text")
    check(pg.locator("#hist button").count() >= 3, "história má záznamy")

    # --- mobil ---
    m = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    mp = m.new_page()
    mp.on("pageerror", lambda e: problems.append(f"mobile pageerror: {e}"))
    mp.goto(base + "/")
    mp.screenshot(path=str(out / "5-mobil.png"))
    mp.goto(base + "/#raw=" + "SPD*1.0*ACC:CZ7820100000002100976587*AM:150*CC:CZK*RN:BETEXA*MSG:hracky")
    mp.wait_for_timeout(1200)
    sw = mp.evaluate("document.documentElement.scrollWidth")
    check(sw <= 390, f"mobil bez horizontálneho scrollu ({sw})")
    check(mp.input_value("#f-amount") == "150,00", "mobil #raw= odkaz")
    mp.screenshot(path=str(out / "6-mobil-vysledok.png"), full_page=True)
    b.close()

real = [x for x in problems if "favicon" not in x]
print("\nproblémy:", *real or ["žiadne"], sep="\n  ")
print("externé požiadavky:", ext or "žiadne")
if real: fails.append("konzola/CSP")
if ext: fails.append("externé požiadavky")
print("\nVÝSLEDOK:", "PASS" if not fails else f"FAIL ({len(fails)})")
sys.exit(1 if fails else 0)
