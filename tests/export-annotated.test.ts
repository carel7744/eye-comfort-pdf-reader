import { describe, expect, it } from "vitest";
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFHexString } from "pdf-lib";
import { buildAnnotatedPdfBytes } from "../src/export";
import type { DocState } from "../src/storage";

async function blankPdf(pages: number): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i++) pdf.addPage([400, 600]);
  const bytes = await pdf.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function annotContents(pdf: PDFDocument, pageIndex: number): string[] {
  const page = pdf.getPage(pageIndex);
  const annots = page.node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) return [];
  const out: string[] = [];
  for (let i = 0; i < annots.size(); i++) {
    const dict = pdf.context.lookup(annots.get(i));
    if (dict instanceof PDFDict) {
      const contents = dict.lookup(PDFName.of("Contents"));
      if (contents instanceof PDFHexString) out.push(contents.decodeText());
    }
  }
  return out;
}

const baseState: DocState = {
  lastPage: 1,
  bookmarks: [],
  notes: {},
  highlights: [],
  strokes: [],
  markers: [],
  visitedPages: [1],
};

describe("buildAnnotatedPdfBytes (v0.5 notes/markers/bookmarks)", () => {
  it("embeds a Persian page note as a sticky-note annotation, text intact", async () => {
    const state: DocState = {
      ...baseState,
      notes: { "2": "این نکتهٔ مهم فیزیک است — فرمول را حفظ کن" },
    };
    const out = await buildAnnotatedPdfBytes(await blankPdf(3), state);
    const pdf = await PDFDocument.load(out);
    expect(pdf.getPageCount()).toBe(3);
    expect(annotContents(pdf, 1)).toEqual(["این نکتهٔ مهم فیزیک است — فرمول را حفظ کن"]);
    expect(annotContents(pdf, 0)).toEqual([]);
  });

  it("embeds markers and bookmarks, stacked on the same page", async () => {
    const state: DocState = {
      ...baseState,
      bookmarks: [1],
      markers: [
        { id: "m1", page: 1, kind: "important", createdAt: 1 },
        { id: "m2", page: 1, kind: "question", createdAt: 2 },
      ],
    };
    const out = await buildAnnotatedPdfBytes(await blankPdf(2), state);
    const pdf = await PDFDocument.load(out);
    const contents = annotContents(pdf, 0);
    expect(contents).toHaveLength(3);
    expect(contents.some((c) => c.includes("Important"))).toBe(true);
    expect(contents.some((c) => c.includes("Question"))).toBe(true);
    expect(contents.some((c) => c.includes("Bookmarked"))).toBe(true);
  });

  it("skips empty notes and out-of-range pages without failing", async () => {
    const state: DocState = {
      ...baseState,
      notes: { "1": "   ", "99": "nowhere" },
      bookmarks: [42],
      markers: [{ id: "m", page: 42, kind: "review", createdAt: 1 }],
    };
    const out = await buildAnnotatedPdfBytes(await blankPdf(1), state);
    const pdf = await PDFDocument.load(out);
    expect(annotContents(pdf, 0)).toEqual([]);
  });

  it("still draws highlights and ink (no annotations added for them)", async () => {
    const state: DocState = {
      ...baseState,
      highlights: [{
        id: "h1", page: 1, color: "#ffd54d", text: "x",
        rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.05 }], createdAt: 1,
      }],
      strokes: [{
        id: "s1", page: 1, tool: "pen", color: "#ff0000", width: 0.004,
        opacity: 1, points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.25 }], createdAt: 1,
      }],
    };
    const out = await buildAnnotatedPdfBytes(await blankPdf(1), state);
    const pdf = await PDFDocument.load(out);
    expect(pdf.getPageCount()).toBe(1);
    expect(out.byteLength).toBeGreaterThan(500);
  });
});
