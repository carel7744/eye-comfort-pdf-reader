/**
 * Export (v0.3):
 *  - Markdown export of a document's highlights, notes, markers and
 *    bookmarks, downloaded as a .md file.
 *  - Annotated-copy export: a NEW PDF (original untouched) with highlight
 *    rectangles and freehand ink drawn onto the pages via pdf-lib.
 *    Notes/markers/bookmarks are not embedded in the PDF copy — use the
 *    Markdown export for those.
 */
import { PDFDocument, rgb } from "pdf-lib";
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

/**
 * Draw highlights + ink onto a copy of the original bytes.
 * Stored coordinates are page-relative with origin at top-left; PDF
 * coordinates have origin at bottom-left, hence the y flips.
 */
export async function exportAnnotatedPdf(
  docName: string,
  originalBytes: ArrayBuffer,
  state: DocState,
): Promise<void> {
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
  const bytes = await pdf.save();
  download(
    new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }),
    `${baseName(docName)}-annotated.pdf`,
  );
}
