import { describe, expect, it } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { buildAnnotatedPdfBytes, buildMarkdown } from "../src/features/export";
import type { DocMarks } from "../src/core/types";

async function blankPdf(pages: number): Promise<ArrayBuffer> {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) pdf.addPage([400, 600]);
  const bytes = await pdf.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function annotContents(pdf: PDFDocument, pageIndex: number): string[] {
  const annots = pdf.getPage(pageIndex).node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) return [];
  const out: string[] = [];
  for (let i = 0; i < annots.size(); i += 1) {
    const dict = pdf.context.lookup(annots.get(i));
    if (dict instanceof PDFDict) {
      const contents = dict.lookup(PDFName.of("Contents"));
      if (contents instanceof PDFHexString) out.push(contents.decodeText());
    }
  }
  return out;
}

const emptyMarks = (): DocMarks => ({ highlights: [], strokes: [], notes: [], markers: [], bookmarks: [] });

const marks: DocMarks = {
  highlights: [{
    id: "h1", docId: "d", page: 2, color: "#f4d06f",
    text: "Torque is force times lever arm", rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    note: "exam", createdAt: 1, updatedAt: 1,
  }],
  strokes: [{
    id: "s1", docId: "d", page: 2, tool: "pen", color: "#d64545", width: 0.004, opacity: 0.9,
    points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.3 }], createdAt: 1,
  }],
  notes: [{
    id: "n1", docId: "d", page: 2, body: "مرور فصل دوم ضروری است",
    quote: "lever arm", color: null, createdAt: 1, updatedAt: 1,
  }],
  markers: [{ id: "m1", docId: "d", page: 2, kind: "important", createdAt: 1 }],
  bookmarks: [{ id: "b1", docId: "d", page: 3, label: "", createdAt: 1 }],
};

describe("buildMarkdown", () => {
  it("groups marks by page and keeps the quote text", () => {
    const md = buildMarkdown("physics.pdf", marks);
    expect(md).toContain("# physics — study notes");
    expect(md).toContain("## Page 2");
    expect(md).toContain("> Torque is force times lever arm");
    expect(md).toContain("Note: exam");
    expect(md).toContain("مرور فصل دوم ضروری است");
    expect(md).toContain("- Important");
    expect(md).toContain("## Page 3");
    expect(md).toContain("- Bookmarked");
  });

  it("says so when nothing is marked", () => {
    expect(buildMarkdown("empty.pdf", emptyMarks())).toContain("No highlights");
  });
});

describe("buildAnnotatedPdfBytes", () => {
  it("returns a copy with the same pages and embedded sticky notes", async () => {
    const original = await blankPdf(3);
    const out = await buildAnnotatedPdfBytes(original, marks);
    const pdf = await PDFDocument.load(out);
    expect(pdf.getPageCount()).toBe(3);
    const contents = annotContents(pdf, 1);
    // page 2 carries one page note and one "important" marker; highlights and
    // ink are drawn into the page content instead of being annotations.
    expect(contents).toHaveLength(2);
    expect(contents.some((text) => text.includes("مرور فصل دوم"))).toBe(true);
    expect(contents.some((text) => text.includes("Important"))).toBe(true);
    expect(annotContents(pdf, 2).some((text) => text.includes("Bookmarked"))).toBe(true);
  });

  it("leaves the original bytes untouched", async () => {
    const original = await blankPdf(1);
    const before = new Uint8Array(original.slice(0)).join(",");
    await buildAnnotatedPdfBytes(original, marks);
    expect(new Uint8Array(original.slice(0)).join(",")).toBe(before);
  });

  it("works with no marks at all", async () => {
    const out = await buildAnnotatedPdfBytes(await blankPdf(2), emptyMarks());
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2);
  });
});
