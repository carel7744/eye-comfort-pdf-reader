/**
 * Export helpers.
 *
 * Markdown export lists highlights, notes, markers and bookmarks per page.
 * The annotated-PDF export writes a NEW copy: the original file is only read,
 * and notes/markers/bookmarks are embedded as sticky-note annotations so
 * Persian text survives (standard PDF fonts cannot encode it).
 */

import { PDFDocument, PDFHexString, PDFName, StandardFonts, rgb } from "pdf-lib";
import type { PDFPage } from "pdf-lib";
import type { DocMarks, MarkerKind } from "../core/types";
import { api } from "../core/bridge";

const MARKER_LABEL: Record<MarkerKind, string> = {
  important: "Important",
  question: "Question",
  review: "Review",
};

const baseName = (name: string): string => name.replace(/\.pdf$/i, "") || "document";

export function buildMarkdown(docTitle: string, marks: DocMarks): string {
  const lines: string[] = [
    `# ${baseName(docTitle)} — study notes`,
    "",
    `Exported ${new Date().toISOString().slice(0, 10)} from Lumen.`,
    "",
  ];
  const pages = new Set<number>([
    ...marks.highlights.map((h) => h.page),
    ...marks.markers.map((m) => m.page),
    ...marks.notes.filter((n) => n.body.trim()).map((n) => n.page),
    ...marks.bookmarks.map((b) => b.page),
  ]);
  if (!pages.size) lines.push("_No highlights, notes, markers or bookmarks yet._", "");
  for (const page of [...pages].sort((a, b) => a - b)) {
    lines.push(`## Page ${page}`, "");
    for (const marker of marks.markers.filter((m) => m.page === page)) {
      lines.push(`- ${MARKER_LABEL[marker.kind]}`);
    }
    if (marks.bookmarks.some((b) => b.page === page)) lines.push("- Bookmarked");
    for (const highlight of marks.highlights.filter((h) => h.page === page)) {
      if (highlight.text) lines.push(`> ${highlight.text.replace(/\n+/g, " ")}`, "");
      if (highlight.note) lines.push(`Note: ${highlight.note}`, "");
    }
    for (const note of marks.notes.filter((n) => n.page === page && n.body.trim())) {
      lines.push(note.body.trim(), "");
    }
    if (lines[lines.length - 1] !== "") lines.push("");
  }
  return lines.join("\n");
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
  marks: DocMarks,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(originalBytes.slice(0));
  const pages = pdf.getPages();
  for (const hl of marks.highlights) {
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
  for (const s of marks.strokes) {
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

  for (const note of marks.notes) {
    const page = pages[note.page - 1];
    if (!page || !note.body.trim()) continue;
    addStickyNote(pdf, page, nextSlot(note.page),
      `Note — page ${note.page}`, note.body.trim(), [0.95, 0.8, 0.25]);
  }
  for (const m of marks.markers) {
    const page = pages[m.page - 1];
    if (!page) continue;
    const badge = MARKER_BADGE[m.kind];
    const slot = nextSlot(m.page);
    addStickyNote(pdf, page, slot,
      `${MARKER_LABEL[m.kind]} — page ${m.page}`,
      `${MARKER_LABEL[m.kind]} (page ${m.page})`, badge.color);
    drawBadge(page, slot, badge.glyph, badge.color);
  }
  for (const bookmark of marks.bookmarks) {
    const page = pages[bookmark.page - 1];
    if (!page) continue;
    const slot = nextSlot(bookmark.page);
    addStickyNote(pdf, page, slot,
      `Bookmarked — page ${bookmark.page}`,
      `Bookmarked (page ${bookmark.page})`, [0.55, 0.35, 0.85]);
    drawBadge(page, slot, "B", [0.55, 0.35, 0.85]);
  }

  return pdf.save();
}


/** Write the Markdown study sheet next to wherever the reader chooses. */
export async function exportMarkdownFile(docTitle: string, marks: DocMarks): Promise<string | null> {
  return api.saveFile(`${baseName(docTitle)}-notes.md`, buildMarkdown(docTitle, marks), "text");
}

/** Write an annotated copy; the original PDF on disk is never touched. */
export async function exportAnnotatedPdfFile(
  docTitle: string,
  originalBytes: ArrayBuffer,
  marks: DocMarks,
): Promise<string | null> {
  const bytes = await buildAnnotatedPdfBytes(originalBytes, marks);
  return api.saveFile(`${baseName(docTitle)}-annotated.pdf`, bytes, "binary");
}
