import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findAll, fold, foldMap, planSearch, searchText } from "../src/core/textfold";

const vectors: [string, string][] = JSON.parse(
  readFileSync(new URL("../crates/reader-core/tests/fold_vectors.json", import.meta.url), "utf8"),
);

describe("text folding (shared vectors with the Rust core)", () => {
  for (const [input, expected] of vectors) {
    it(`fold(${JSON.stringify(input)})`, () => {
      expect(fold(input)).toBe(expected);
      expect(fold(expected)).toBe(expected);
    });
  }
});

describe("foldMap / findAll", () => {
  it("maps matches back to the original text", () => {
    const original = "Le Café  est  Ouvert";
    const hits = findAll(foldMap(original), fold("cafe"));
    expect(hits).toHaveLength(1);
    expect(original.slice(hits[0].start, hits[0].end)).toBe("Café");
  });
  it("finds Persian text typed with Arabic letters inside presentation-form text", () => {
    const original = "ﮐﺘﺎﺏ ﺧﻮﺏ";
    const hits = findAll(foldMap(original), fold("كتاب"));
    expect(hits).toHaveLength(1);
    expect(original.slice(hits[0].start, hits[0].end)).toBe("ﮐﺘﺎﺏ");
  });
  it("ignores ZWNJ and diacritics in the haystack", () => {
    const original = "می\u200Cخواهم مُحَمَّد";
    expect(findAll(foldMap(original), fold("میخواهم"))).toHaveLength(1);
    expect(findAll(foldMap(original), fold("محمد"))).toHaveLength(1);
  });
  it("empty needle matches nothing", () => {
    expect(findAll(foldMap("abc"), "")).toEqual([]);
  });
});

describe("planSearch / searchText (messy real-world Persian PDFs)", () => {
  it("finds a word that the PDF split with spaces inside it", () => {
    const text = "این ک تا ب خوب است";
    const hits = searchText(text, planSearch("کتاب"));
    expect(hits).toHaveLength(1);
    expect(text.slice(hits[0].start, hits[0].end).replace(/ /g, "")).toBe("کتاب");
  });
  it("finds visual-order (reversed) RTL text", () => {
    expect(searchText("ﺏﺎﺘﮐ ﻥﻮﻣﺯﺁ", planSearch("كتاب"))).toHaveLength(1);
  });
  it("Latin queries stay strict about word boundaries inside spaces", () => {
    expect(searchText("a b c", planSearch("ab"))).toHaveLength(0);
    expect(searchText("Quick Brown", planSearch("quick brown"))).toHaveLength(1);
  });
  it("ignores one-letter queries", () => {
    expect(searchText("a a a", planSearch("a"))).toEqual([]);
  });
});
