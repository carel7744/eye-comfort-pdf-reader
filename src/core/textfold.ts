/**
 * Search-text folding — the same rules as `crates/reader-core/src/text.rs`
 * (both are tested against `crates/reader-core/tests/fold_vectors.json`).
 *
 *  - NFKD: PDFs often carry Arabic *presentation forms* (U+FB50…U+FEFF)
 *  - Arabic yeh/kaf variants → Persian (ي ى → ی, ك → ک)
 *  - Arabic-Indic and Persian digits → ASCII digits
 *  - NUL (unmapped glyphs), diacritics, tatweel, zero-width/bidi marks dropped; Latin accents dropped
 *  - lower-case, whitespace collapsed
 */

const DROP = /[\u0000\u0300-\u036F\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/;

function mapChar(c: string): string {
  switch (c) {
    case "\u064A": case "\u0649": case "\u06D2": case "\u06CE": return "\u06CC";
    case "\u0643": return "\u06A9";
    case "\u06C1": case "\u06BE": return "\u0647";
    default: {
      const code = c.codePointAt(0)!;
      if (code >= 0x0660 && code <= 0x0669) return String.fromCharCode(48 + code - 0x0660);
      if (code >= 0x06f0 && code <= 0x06f9) return String.fromCharCode(48 + code - 0x06f0);
      return c;
    }
  }
}

export interface Folded {
  text: string;
  /** For each folded UTF-16 unit: offset in the original string where its source character starts. */
  starts: number[];
  /** … and where it ends (exclusive). */
  ends: number[];
}

/** Fold `input`, remembering which original characters every folded character came from. */
export function foldMap(input: string, compact = false): Folded {
  const out: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let pos = 0;
  let lastSpace = true;
  for (const ch of input) {
    const start = pos;
    pos += ch.length;
    for (const d of ch.normalize("NFKD")) {
      if (DROP.test(d)) continue;
      const m = mapChar(d);
      if (/\s/u.test(m)) {
        if (compact || lastSpace) continue;
        out.push(" ");
        starts.push(start);
        ends.push(pos);
        lastSpace = true;
        continue;
      }
      for (const lower of m.toLowerCase()) {
        if (DROP.test(lower)) continue;
        for (let i = 0; i < lower.length; i += 1) {
          out.push(lower[i]);
          starts.push(start);
          ends.push(pos);
        }
        lastSpace = false;
      }
    }
  }
  while (out.length && out[out.length - 1] === " ") {
    out.pop();
    starts.pop();
    ends.pop();
  }
  return { text: out.join(""), starts, ends };
}

export function fold(input: string): string {
  return foldMap(input).text;
}

/** Original-text ranges of every (non-overlapping) occurrence of `needle` (already folded). */
export function findAll(haystack: Folded, needle: string): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  if (!needle) return found;
  let index = haystack.text.indexOf(needle);
  while (index !== -1) {
    found.push({ start: haystack.starts[index], end: haystack.ends[index + needle.length - 1] });
    index = haystack.text.indexOf(needle, index + needle.length);
  }
  return found;
}

const RTL_SCRIPT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

export interface SearchPlan {
  /** Strings to look for in the folded (and, for `compact`, space-less) page text. */
  needles: string[];
  compact: boolean;
}

/**
 * How to search for `query`.
 *
 * Latin text: plain folded substring. Arabic-script text needs more care
 * because real PDFs are messy: many producers put spaces inside words
 * ("ک تا ب") or store RTL runs in *visual* order (letters reversed). So for
 * RTL queries we ignore spaces on both sides and also try the reversed query.
 */
export function planSearch(query: string): SearchPlan {
  const plain = fold(query);
  if (!RTL_SCRIPT.test(plain)) return { needles: plain ? [plain] : [], compact: false };
  const compact = foldMap(query, true).text;
  const reversed = [...compact].reverse().join("");
  return { needles: reversed === compact ? [compact] : [compact, reversed], compact: true };
}

/** All occurrences of a plan in `text` (ranges in `text` coordinates), sorted, de-overlapped. */
export function searchText(text: string, plan: SearchPlan): { start: number; end: number }[] {
  if (!plan.needles.length || plan.needles.every((n) => n.length < 2)) return [];
  const folded = foldMap(text, plan.compact);
  const all = plan.needles.flatMap((n) => (n.length >= 2 ? findAll(folded, n) : []));
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { start: number; end: number }[] = [];
  for (const hit of all) if (!out.length || hit.start >= out[out.length - 1].end) out.push(hit);
  return out;
}
