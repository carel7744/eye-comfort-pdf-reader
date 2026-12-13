import { describe, expect, it } from "vitest";
import {
  tokenize, splitSentences, summarize, keyConcepts, generateFlashcards,
  flashcardsToMarkdown, flashcardsToAnkiTsv, searchNotes, normalizeText,
} from "../src/study";

const EN_TEXT = [
  "Reading comfort depends on lighting, contrast and regular breaks during long study sessions.",
  "The reader adjusts page brightness and warmth so the page never glares like pure white paper.",
  "Regular breaks protect reading comfort because the eyes refocus on distant objects.",
  "Photosynthesis converts sunlight into chemical energy inside green plant leaves.",
  "Contrast and lighting together decide whether long reading sessions stay comfortable.",
  "A focus timer and mandatory breaks structure the study session into calm blocks.",
].join(" ");

const FA_TEXT = [
  "استراحت چشم هنگام مطالعهٔ طولانی اهمیت زیادی دارد و خستگی را کمتر می‌کند.",
  "نور مناسب و کنتراست صفحه روی راحتی مطالعه اثر مستقیم می‌گذارد.",
  "قاعدهٔ بیست بیست بیست می‌گوید هر بیست دقیقه به دوردست نگاه کن.",
  "استراحت منظم چشم باعث می‌شود مطالعهٔ طولانی خسته‌کننده نشود.",
].join(" ");

describe("tokenize / normalize", () => {
  it("drops English stopwords and short tokens", () => {
    expect(tokenize("The comfort of reading is in the lighting"))
      .toEqual(["comfort", "reading", "lighting"]);
  });
  it("drops Persian stopwords and normalises Arabic yeh/kaf", () => {
    expect(normalizeText("كتاب يادگيري")).toBe("کتاب یادگیری");
    expect(tokenize("استراحت چشم در مطالعه")).toEqual(["استراحت", "چشم", "مطالعه"]);
  });
});

describe("splitSentences", () => {
  it("splits English sentences and drops fragments", () => {
    const s = splitSentences(EN_TEXT + " 12");
    expect(s).toHaveLength(6);
    expect(s[0]).toContain("Reading comfort");
  });
  it("splits Persian sentences", () => {
    expect(splitSentences(FA_TEXT)).toHaveLength(4);
  });
});

describe("summarize (extractive)", () => {
  it("returns verbatim sentences in original order, capped", () => {
    const { sentences, sourceSentences } = summarize(EN_TEXT, 3);
    expect(sourceSentences).toBe(6);
    expect(sentences).toHaveLength(3);
    for (const s of sentences) expect(EN_TEXT).toContain(s);
    const idx = sentences.map((s) => EN_TEXT.indexOf(s));
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });
  it("prefers on-topic sentences over the photosynthesis outlier", () => {
    const { sentences } = summarize(EN_TEXT, 3);
    expect(sentences.join(" ")).not.toContain("Photosynthesis");
  });
  it("summarises Persian text", () => {
    const { sentences } = summarize(FA_TEXT, 2);
    expect(sentences).toHaveLength(2);
    expect(sentences.join(" ")).toContain("استراحت");
  });
  it("handles empty/short text", () => {
    expect(summarize("").sentences).toEqual([]);
    expect(summarize("One short sentence here now.").sentences).toHaveLength(1);
  });
});

describe("keyConcepts", () => {
  it("finds repeated terms with context", () => {
    const concepts = keyConcepts(EN_TEXT, 8);
    const terms = concepts.map((c) => c.term);
    expect(terms.some((x) => x.includes("comfort"))).toBe(true);
    expect(terms.some((x) => x.includes("breaks"))).toBe(true);
    expect(concepts[0].count).toBeGreaterThanOrEqual(2);
    expect(concepts[0].context.length).toBeGreaterThan(10);
  });
  it("finds Persian concepts", () => {
    const terms = keyConcepts(FA_TEXT, 8).map((c) => c.term);
    expect(terms.some((x) => x.includes("استراحت"))).toBe(true);
  });
});

describe("generateFlashcards", () => {
  let n = 0;
  const id = () => `id-${++n}`;

  it("turns 'Term: definition' into a card", () => {
    const cards = generateFlashcards(
      [{ text: "Photosynthesis: the process plants use to convert sunlight into energy.",
         source: "bio.pdf", page: 4 }], id, 1000);
    expect(cards).toHaveLength(1);
    expect(cards[0].front).toBe("Photosynthesis");
    expect(cards[0].back).toContain("convert sunlight");
    expect(cards[0]).toMatchObject({ source: "bio.pdf", page: 4, known: 0, unknown: 0 });
  });

  it("makes cloze cards from a passage and dedupes fronts", () => {
    const input = { text: EN_TEXT, source: "reader.pdf", page: 1 };
    const cards = generateFlashcards([input, input], id, 1000);
    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards.length).toBeLessThanOrEqual(3);
    expect(cards[0].front).toContain("____");
    const fronts = cards.map((c) => c.front);
    expect(new Set(fronts).size).toBe(fronts.length);
  });

  it("falls back to a recall card for short passages", () => {
    const cards = generateFlashcards(
      [{ text: "Water boils at one hundred degrees.", source: "chem.pdf", page: 2 }], id, 1000);
    expect(cards).toHaveLength(1);
    expect(cards[0].back).toContain("Water boils");
  });

  it("skips tiny inputs", () => {
    expect(generateFlashcards([{ text: "hi", source: "x.pdf", page: 1 }], id)).toEqual([]);
  });
});

describe("flashcard export", () => {
  const cards = generateFlashcards(
    [{ text: "Mitochondria: the organelle that produces most cellular energy.",
       source: "bio.pdf", page: 7 }], () => "fixed", 1000);

  it("markdown includes front, back and source", () => {
    const md = flashcardsToMarkdown(cards);
    expect(md).toContain("## Mitochondria");
    expect(md).toContain("bio.pdf — page 7");
  });
  it("anki TSV is tab-separated with <br> and tags", () => {
    const tsv = flashcardsToAnkiTsv(cards);
    const cols = tsv.trim().split("\t");
    expect(cols).toHaveLength(3);
    expect(cols[0]).toBe("Mitochondria");
    expect(cols[2]).toContain("page-7");
  });
  it("empty exports are safe", () => {
    expect(flashcardsToMarkdown([])).toContain("No flashcards");
    expect(flashcardsToAnkiTsv([])).toBe("");
  });
});

describe("searchNotes", () => {
  const docs = [
    { docId: "a", name: "physics.pdf",
      notes: { "3": "Remember the torque formula for the exam", "5": "unrelated" },
      highlights: [{ page: 3, text: "Torque is force times lever arm" }] },
    { docId: "b", name: "زیست.pdf",
      notes: { "2": "فتوسنتز در کلروپلاست انجام می‌شود" }, highlights: [] },
  ];

  it("finds notes and highlights across documents, case-insensitive", () => {
    const hits = searchNotes(docs, "TORQUE");
    expect(hits).toHaveLength(2);
    expect(hits.map((h) => h.kind).sort()).toEqual(["highlight", "note"]);
    expect(hits[0].docName).toBe("physics.pdf");
  });
  it("finds Persian notes", () => {
    const hits = searchNotes(docs, "فتوسنتز");
    expect(hits).toHaveLength(1);
    expect(hits[0].page).toBe(2);
  });
  it("ignores tiny queries", () => {
    expect(searchNotes(docs, "t")).toEqual([]);
  });
});
