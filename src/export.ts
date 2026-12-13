/**
 * Export (v0.3):
 *  - Markdown export of a document's highlights, notes, markers and
 *    bookmarks, downloaded as a .md file.
 *  - Annotated-copy export: a NEW PDF (original untouched) with highlight
 *    rectangles and freehand ink drawn onto the pages via pdf-lib (v0.5:
 *    per-page notes, markers and bookmarks are embedded too — as sticky
 *    -note text annotations, which carry full Unicode incl. Persian,
 *    plus a small visible badge drawn in the page margin).
 */
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  StandardFonts,
  rgb,
  type PDFPage,
} from "pdf-lib";
import type { DocState, MarkerKind } from "./storage";

const MARKER_LABEL: Record<MarkerKind, string> = {
  important: "❗ Important",
  question: "❓ Question",
  review: "🔁 Review",
};

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const baseName = (name: string) => name.replace(/\.pdf$/i, "") || "document";

export function buildMarkdown(docName: string, state: DocState): string {
  const lines: string[] = [
    `# ${baseName(docName)} — study notes`,
    "",
    `Exported ${new Date().toISOString().slice(0, 10)} from Eye-Comfort PDF Study Reader.`,
    "",
  ];
  const pages = new Set<number>([
    ...state.highlights.map((h) => h.page),
    ...state.markers.map((m) => m.page),
    ...Object.keys(state.notes).filter((p) => state.notes[p].trim()).map(Number),
    ...state.bookmarks,
  ]);
  if (!pages.size) lines.push("_No highlights, notes, markers or bookmarks yet._", "");
  for (const page of [...pages].sort((a, b) => a - b)) {
    lines.push(`## Page ${page}`, "");
    for (const m of state.markers.filter((x) => x.page === page)) {
      lines.push(`- ${MARKER_LABEL[m.kind]}`);
    }
    if (state.bookmarks.includes(page)) lines.push("- 🔖 Bookmarked");
    for (const hl of state.highlights.filter((h) => h.page === page)) {
      if (hl.text) lines.push(`> ${hl.text.replace(/\n+/g, " ")}`, "");
    }
    const note = state.notes[String(page)]?.trim();
    if (note) lines.push(note, "");
    if (lines[lines.length - 1] !== "") lines.push("");
  }
  return lines.join("\n");
}

export function exportMarkdown(docName: string, state: DocState): void {
  download(
    new Blob([buildMarkdown(docName, state)], { type: "text/markdown;charset=utf-8" }),
    `${baseName(docName)}-notes.md`,
  );
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { r: 1, g: 0.84, b: 0.3 };
  const n = parseInt(m[1], 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

const MARKER_BADGE: Record<MarkerKind, { glyph: string; color: [number, number, number] }> = {
  important: { glyph: "!", color: [0.85, 0.25, 0.2] },
  question: { glyph: "?", color: [0.15, 0.45, 0.85] },
  review: { glyph: "R", color: [0.15, 0.65, 0.35] },
};

/**
 * Attach a sticky-note (Text) annotation to a page. Contents/title are
 * written as UTF-16BE hex strings, so Persian notes survive intact —
 * unlike drawn page text, which the standard PDF fonts cannot encode.
 * `slot` stacks several notes down the top-right margin without overlap.
 */
function addStickyNote(
  pdf: PDFDocument,
  page: PDFPage,
  slot: number,
  title: string,
  contents: string,
  color: [number, number, number],
): void {
  const { width, height } = page.getSize();
  const size = 18;
  const x = Math.max(0, width - size - 6);
  const y = Math.max(0, height - size - 6 - slot * (size + 4));
  const annot = pdf.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: [x, y, x + size, y + size],
    Contents: PDFHexString.fromText(contents),
    T: PDFHexString.fromText(title),
    Name: "Comment",
    C: color,
    F: 4, // print flag
    Open: false,
  });
  const ref = pdf.context.register(annot);
  const existing = page.node.lookup(PDFName.of("Annots"));
  if (existing && "push" in existing) {
    (existing as { push: (r: unknown) => void }).push(ref);
  } else {
    page.node.set(PDFName.of("Annots"), pdf.context.obj([ref]));
  }
}

/**
 * Draw highlights + ink onto a copy of the original bytes, and embed
 * notes/markers/bookmarks as sticky-note annotations with margin badges.
 * Stored coordinates are page-relative with origin at top-left; PDF
 * coordinates have origin at bottom-left, hence the y flips.
 * Returns the new PDF bytes (separated from download for unit tests).
 */
export async function buildAnnotatedPdfBytes(
  originalBytes: ArrayBuffer,
  state: DocState,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(originalBytes.slice(0));
  const pages = pdf.getPages();
  for (const hl of state.highlights) {
    const page = pages[hl.page - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const c = hexToRgb(hl.color);
    for (const r of hl.rects) {
      page.drawRectangle({
        x: r.x * width,
        y: height - (r.y + r.h) * height,
        width: r.w * width,
        height: r.h * height,
        color: rgb(c.r, c.g, c.b),
        opacity: 0.4,
      });
    }
  }
  for (const s of state.strokes) {
    const page = pages[s.page - 1];
    if (!page || s.points.length < 2) continue;
    const { width, height } = page.getSize();
    const c = hexToRgb(s.color);
    for (let i = 1; i < s.points.length; i++) {
      page.drawLine({
        start: { x: s.points[i - 1].x * width, y: height - s.points[i - 1].y * height },
        end: { x: s.points[i].x * width, y: height - s.points[i].y * height },
        thickness: Math.max(0.5, s.width * width),
        color: rgb(c.r, c.g, c.b),
        opacity: s.opacity,
      });
    }
  }
  // Notes, markers, bookmarks -> sticky-note annotations + margin badges.
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const slotByPage = new Map<number, number>();
  const nextSlot = (pageNum: number): number => {
    const slot = slotByPage.get(pageNum) ?? 0;
    slotByPage.set(pageNum, slot + 1);
    return slot;
  };
  const drawBadge = (
    page: PDFPage,
    slot: number,
    glyph: string,
    color: [number, number, number],
  ): void => {
    const { width, height } = page.getSize();
    const size = 14;
    const x = Math.max(0, width - size - 8);
    const y = Math.max(0, height - size - 8 - slot * 22);
    page.drawRectangle({
      x, y, width: size, height: size,
      color: rgb(color[0], color[1], color[2]),
      opacity: 0.9,
    });
    page.drawText(glyph, {
      x: x + (size - font.widthOfTextAtSize(glyph, 10)) / 2,
      y: y + 3.5,
      size: 10,
      font,
      color: rgb(1, 1, 1),
    });
  };

  for (const [pageKey, note] of Object.entries(state.notes)) {
    const pageNum = Number(pageKey);
    const page = pages[pageNum - 1];
    if (!page || !note.trim()) continue;
    addStickyNote(pdf, page, nextSlot(pageNum),
      `Note — page ${pageNum}`, note.trim(), [0.95, 0.8, 0.25]);
  }
  for (const m of state.markers) {
    const page = pages[m.page - 1];
    if (!page) continue;
    const badge = MARKER_BADGE[m.kind];
    const slot = nextSlot(m.page);
    addStickyNote(pdf, page, slot,
      `${MARKER_LABEL[m.kind]} — page ${m.page}`,
      `${MARKER_LABEL[m.kind]} (page ${m.page})`, badge.color);
    drawBadge(page, slot, badge.glyph, badge.color);
  }
  for (const pageNum of state.bookmarks) {
    const page = pages[pageNum - 1];
    if (!page) continue;
    const slot = nextSlot(pageNum);
    addStickyNote(pdf, page, slot,
      `Bookmarked — page ${pageNum}`,
      `🔖 Bookmarked (page ${pageNum})`, [0.55, 0.35, 0.85]);
    drawBadge(page, slot, "B", [0.55, 0.35, 0.85]);
  }

  return pdf.save();
}

export async function exportAnnotatedPdf(
  docName: string,
  originalBytes: ArrayBuffer,
  state: DocState,
): Promise<void> {
  const bytes = await buildAnnotatedPdfBytes(originalBytes, state);
  download(
    new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
    `${baseName(docName)}-annotated.pdf`,
  );
}
