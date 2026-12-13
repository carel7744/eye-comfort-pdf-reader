#!/usr/bin/env python3
"""Generate synthetic PDF fixtures for the automated tests.

Everything here is generated from scratch (no third-party or personal
documents). Output: test/fixtures/*.pdf   (git-ignored; rebuilt by `npm run fixtures`)
Requires PyMuPDF:  pip install pymupdf
"""
import os, sys
try:
    import pymupdf as fitz
except ImportError:  # older releases
    import fitz

OUT = os.path.join(os.path.dirname(__file__), "..", "test", "fixtures")
os.makedirs(OUT, exist_ok=True)

FA_FONT = None
for cand in ("/usr/share/fonts/google-noto/NotoSansArabic-Regular.ttf",
             "/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf",
             "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
             "/usr/share/fonts/dejavu/DejaVuSans.ttf",
             "C:/Windows/Fonts/tahoma.ttf", "C:/Windows/Fonts/arial.ttf"):
    if os.path.exists(cand):
        FA_FONT = cand
        break
if FA_FONT is None:
    # Without an Arabic/Persian-capable font the fa fixtures silently become
    # "???" text, which fails e2e far away from the real cause. Fail here.
    sys.exit("ERROR: no Arabic/Persian font found (looked for Noto Sans Arabic "
             "and DejaVu Sans). Install fonts-noto-core / fonts-dejavu-core.")

PARA = ("The quick brown fox jumps over the lazy dog. Reading comfort depends on "
        "contrast, spacing and regular rest. ")

def save(doc, name):
    path = os.path.join(OUT, name)
    doc.save(path, garbage=3, deflate=True)
    print(f"{name}: {doc.page_count} pages, {os.path.getsize(path)//1024} KiB")

def text_page(doc, n, size=(612, 792), title=None):
    page = doc.new_page(width=size[0], height=size[1])
    page.insert_text((60, 80), title or f"Page {n}", fontsize=20)
    y = 120
    for i in range(14):
        page.insert_text((60, y), f"{PARA}Line {i + 1}.", fontsize=10)
        y += 16
    return page

def en_small():
    d = fitz.open()
    for i in range(3):
        text_page(d, i + 1, title=f"English sample — page {i + 1}")
    d.set_toc([[1, "Chapter one", 1], [1, "Chapter two", 2], [2, "Section 2.1", 3]])
    save(d, "en-small.pdf")

def fa_rtl():
    d = fitz.open()
    lines = ["این یک سند آزمایشی فارسی است.",
             "مطالعهٔ راحت نیازمند کنتراست مناسب و استراحت منظم است.",
             "اعداد فارسی: ۱۲۳۴۵۶۷۸۹۰ و عربی: ١٢٣٤٥٦٧٨٩٠",
             "كتاب يك ياد — حروف عربی و فارسی (ي ك) برای تست نرمال‌سازی",
             "Mixed متن English and فارسی together ۱۴۰۴"]
    for n in range(3):
        page = d.new_page()
        if FA_FONT:
            page.insert_font(fontname="fa", fontfile=FA_FONT)
        y = 100
        for _ in range(3):
            for s in lines:
                rect = fitz.Rect(40, y, 572, y + 44)
                page.insert_textbox(rect, s, fontname="fa" if FA_FONT else "helv",
                                    fontsize=13, align=2)
                y += 40
        page.insert_text((60, 60), f"fa-{n + 1}", fontsize=10)
    save(d, "fa-rtl.pdf")


FA_HTML = """<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<style>body{font-family:"Noto Sans Arabic","Tahoma","Segoe UI",sans-serif;font-size:16px;line-height:2}</style><body>
<h1>سند آزمایشی فارسی</h1>
<p>این یک سند آزمایشی فارسی است. مطالعهٔ راحت نیازمند کنتراست مناسب و استراحت منظم است.</p>
<p>اعداد فارسی: ۱۲۳۴۵۶۷۸۹۰ و سال ۱۴۰۴. کتاب و یاد گرفتن، می‌خواهم.</p>
<p>Mixed متن English and فارسی together.</p>
<script>for(let i=0;i<60;i++){const p=document.createElement('p');p.textContent='ردیف '+(i+1)+' — مطالعه کتاب و یادگیری مداوم بهتر از مرور شبانه است.';document.body.appendChild(p)}</script>
"""

def fa_chromium():
    """Persian PDF printed by a real browser engine: shaped glyphs, ToUnicode map,
    spaces inside words — the messy text layer real Persian PDFs have."""
    import shutil, subprocess, tempfile
    exe = os.environ.get("CHROMIUM_PATH") or next((shutil.which(n) for n in ("chromium", "chromium-browser", "google-chrome", "chrome", "msedge") if shutil.which(n)), None)
    if not exe:
        print("fa-chromium.pdf: skipped (no Chromium/Chrome/Edge found)")
        return
    with tempfile.TemporaryDirectory() as tmp:
        html = os.path.join(tmp, "fa.html")
        open(html, "w", encoding="utf8").write(FA_HTML)
        out = os.path.join(OUT, "fa-chromium.pdf")
        subprocess.run([exe, "--headless", "--no-sandbox", "--disable-gpu", "--no-pdf-header-footer",
                        f"--print-to-pdf={out}", "file://" + html.replace("\\", "/")],
                       check=False, capture_output=True, timeout=60)
        print("fa-chromium.pdf:", "ok" if os.path.exists(out) else "FAILED")

def large_textbook(pages=400):
    d = fitz.open()
    for i in range(pages):
        p = text_page(d, i + 1, title=f"Textbook page {i + 1}")
        if i % 25 == 0:
            pm = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 320, 200), False)
            pm.set_rect(pm.irect, (90 + i % 120, 140, 200))
            p.insert_image(fitz.Rect(60, 400, 380, 600), pixmap=pm)
    toc = [[1 if k % 20 == 0 else 2, f"Entry {k}", (k * 3) % pages + 1] for k in range(1500)]
    d.set_toc(toc)
    save(d, "large-textbook.pdf")

def many_pages(pages=1500):
    d = fitz.open()
    for i in range(pages):
        p = d.new_page(width=400, height=560)
        p.insert_text((40, 60), f"Light page {i + 1}", fontsize=14)
    save(d, "many-pages.pdf")

def toc_heavy():
    d = fitz.open()
    for i in range(120):
        text_page(d, i + 1)
    d.set_toc([[1 if k % 10 == 0 else 2, f"Heading {k}", (k % 120) + 1] for k in range(4000)])
    save(d, "toc-heavy.pdf")

def scanned():
    """Image-only pages: no text layer, like a scanned book."""
    src = fitz.open()
    for i in range(3):
        text_page(src, i + 1, title=f"Scanned page {i + 1}")
    d = fitz.open()
    for page in src:
        pix = page.get_pixmap(dpi=110)
        np = d.new_page(width=page.rect.width, height=page.rect.height)
        np.insert_image(np.rect, pixmap=pix)
    save(d, "scanned.pdf")

def rotated():
    d = fitz.open()
    for i, rot in enumerate((0, 90, 180, 270)):
        p = text_page(d, i + 1, title=f"Rotated {rot}")
        p.set_rotation(rot)
    save(d, "rotated.pdf")

def mixed_sizes():
    d = fitz.open()
    sizes = [(595, 842), (612, 792), (842, 595), (420, 595), (300, 300), (595, 842)]
    for i, s in enumerate(sizes):
        text_page(d, i + 1, size=s, title=f"Size {s[0]}x{s[1]}")
    save(d, "mixed-sizes.pdf")

def images():
    d = fitz.open()
    for i in range(3):
        p = text_page(d, i + 1)
        for k in range(4):
            pm = fitz.Pixmap(fitz.csRGB, fitz.IRect(0, 0, 200, 120), False)
            pm.set_rect(pm.irect, (40 + 50 * k, 90 + 30 * i, 200 - 20 * k))
            p.insert_image(fitz.Rect(60 + 120 * k, 380, 160 + 120 * k, 440), pixmap=pm)
    save(d, "images.pdf")

def damaged():
    good = os.path.join(OUT, "en-small.pdf")
    data = open(good, "rb").read()
    open(os.path.join(OUT, "damaged-truncated.pdf"), "wb").write(data[: len(data) // 2])
    open(os.path.join(OUT, "damaged-garbage.pdf"), "wb").write(b"%PDF-1.7\n" + os.urandom(2048))
    open(os.path.join(OUT, "not-a-pdf.pdf"), "wb").write(b"hello, this is not a PDF")
    print("damaged fixtures written")

if __name__ == "__main__":
    en_small(); fa_rtl(); fa_chromium(); large_textbook(); many_pages(); toc_heavy()
    scanned(); rotated(); mixed_sizes(); images(); damaged()
