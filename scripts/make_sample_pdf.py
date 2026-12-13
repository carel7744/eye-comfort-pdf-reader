#!/usr/bin/env python3
"""Generate test/sample.pdf — a tiny hand-built PDF (no dependencies).

English text only: correct Persian shaping/embedding needs a font + shaping
engine (e.g. reportlab + arabic_reshaper + python-bidi + a TTF), which is not
installed in the v0.1 environment. Persian UI/RTL is tested in the app shell;
a Persian-content sample PDF is a follow-up once fonts are available.
"""
import pathlib

PAGES = [
    [
        "Eye-Comfort PDF Study Reader - sample document",
        "",
        "Page one. Use this file to test opening, navigation, zoom,",
        "fit-width, thumbnails, search, highlighting and notes.",
        "",
        "Select this sentence with the mouse and pick a highlight color.",
        "The highlight is stored page-relative and survives reopening.",
        "",
        "Search for the word comfort to see results across pages.",
        "Reading comfort is about light, contrast and regular breaks.",
    ],
    [
        "Page two - study notes",
        "",
        "Bookmarks: press the star in the toolbar to mark this page.",
        "Notes: write a note for this page in the Notes tab.",
        "Position restore: close and reopen the file; you should land",
        "back on the last page you read.",
        "",
        "Themes: try Deep Dark, Warm Dark, Sepia, Warm Light, Natural.",
        "Adjust brightness, warmth, contrast and grayscale in settings.",
        "Comfort reminder: the break overlay cannot be dismissed early.",
    ],
    [
        "Page three - focus",
        "",
        "Start the focus timer in the settings panel.",
        "Set the break interval to 0.05 minutes to test the overlay fast.",
        "",
        "Persian interface: press the language button in the toolbar;",
        "the whole UI switches to Persian with right-to-left layout.",
        "A Persian-content sample page is planned once font embedding",
        "is available; this sample intentionally stays English-only.",
        "",
        "End of sample. Comfort, focus, study.",
    ],
]


def esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def content_stream(lines):
    out = ["BT", "/F1 15 Tf", "56 760 Td", "22 TL"]
    for i, line in enumerate(lines):
        if i:
            out.append("T*")
        out.append(f"({esc(line)}) Tj")
    out.append("ET")
    return "\n".join(out).encode("latin-1")


def build() -> bytes:
    objects = []  # list of bytes, object numbers start at 1

    def add(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    font_id = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    page_ids = []
    content_ids = []
    for lines in PAGES:
        stream = content_stream(lines)
        cid = add(b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream))
        content_ids.append(cid)
        page_ids.append(None)  # placeholder, filled after pages root exists

    kids_placeholder = " ".join("0 0 R" for _ in PAGES)
    pages_id = add(
        ("<< /Type /Pages /Kids [%s] /Count %d >>" % (kids_placeholder, len(PAGES))).encode()
    )
    real_page_ids = []
    for cid in content_ids:
        pid = add(
            (
                "<< /Type /Page /Parent %d 0 R /MediaBox [0 0 595 842] "
                "/Resources << /Font << /F1 %d 0 R >> >> /Contents %d 0 R >>"
                % (pages_id, font_id, cid)
            ).encode()
        )
        real_page_ids.append(pid)
    kids = " ".join("%d 0 R" % p for p in real_page_ids)
    objects[pages_id - 1] = (
        "<< /Type /Pages /Kids [%s] /Count %d >>" % (kids, len(PAGES))
    ).encode()
    # Outline (table of contents) so the TOC sidebar can be tested:
    # 1 Introduction -> p1, 1.1 Highlights -> p1, 2 Study notes -> p2, 3 Focus -> p3
    outline_id = add(b"")  # placeholder, filled below
    item_specs = [
        ("1 Introduction", 0, 1),      # title, page index, child count
        ("1.1 Highlights and search", 0, 0),
        ("2 Study notes", 1, 0),
        ("3 Focus", 2, 0),
    ]
    item_ids = [add(b"") for _ in item_specs]
    # structure: item0 has child item1; top level: 0, 2, 3
    parents = [outline_id, item_ids[0], outline_id, outline_id]
    nexts = [item_ids[2], None, item_ids[3], None]
    prevs = [None, None, item_ids[0], item_ids[2]]
    for (title, page_idx, kids_n), iid, parent, nxt, prv in zip(
        item_specs, item_ids, parents, nexts, prevs
    ):
        parts = [
            "<< /Title (%s)" % esc(title),
            "/Parent %d 0 R" % parent,
            "/Dest [%d 0 R /XYZ 0 842 null]" % real_page_ids[page_idx],
        ]
        if prv:
            parts.append("/Prev %d 0 R" % prv)
        if nxt:
            parts.append("/Next %d 0 R" % nxt)
        if kids_n:
            parts.append("/First %d 0 R /Last %d 0 R /Count %d" % (item_ids[1], item_ids[1], kids_n))
        parts.append(">>")
        objects[iid - 1] = " ".join(parts).encode()
    objects[outline_id - 1] = (
        "<< /Type /Outlines /First %d 0 R /Last %d 0 R /Count 4 >>"
        % (item_ids[0], item_ids[3])
    ).encode()
    catalog_id = add(
        ("<< /Type /Catalog /Pages %d 0 R /Outlines %d 0 R /PageMode /UseOutlines >>"
         % (pages_id, outline_id)).encode()
    )

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (i, body)
    xref = len(out)
    out += b"xref\n0 %d\n" % (len(objects) + 1)
    out += b"0000000000 65535 f \n"
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        catalog_id,
        xref,
    )
    return bytes(out)


if __name__ == "__main__":
    target = pathlib.Path(__file__).resolve().parent.parent / "test" / "sample.pdf"
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(build())
    print(f"wrote {target} ({target.stat().st_size} bytes)")
