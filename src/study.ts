/**
 * Intelligent-study helpers (v0.4) — deliberately LOCAL and extractive.
 *
 * Nothing here calls a network or an AI model. Summaries are sentences
 * lifted verbatim from the document and ranked by term frequency; key
 * concepts are frequent terms; flashcards are generated from the user's
 * own selected text / highlights. The UI labels these as local extractive
 * tools so nobody mistakes them for generative AI.
 */

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  source: string; // document name
  page: number;
  createdAt: number;
  /** Review progress, persisted with the card. */
  known: number;
  unknown: number;
  lastReviewed: number | null;
}

export interface KeyConcept {
  term: string;
  count: number;
  /** First sentence containing the term, as context. */
  context: string;
}

/* ---------------- tokenising (EN + FA) ---------------- */

const EN_STOP = new Set(
  ("a an the and or but if then else when while of at by for with about into " +
   "through after over between out against during without before under around among " +
   "is are was were be been being have has had do does did will would shall should " +
   "can could may might must i you he she it we they this that these those as to in " +
   "on from not no yes so such than too very just also more most other some any each " +
   "which who whom what where why how all both few own same only once here there").split(" "),
);

const FA_STOP = new Set(
  ("و در به از که این را با است برای آن یک شود می‌شود نمی‌شود ها های کرد کنند " +
   "شود شده باشد بود هستند نیست بر تا نیز هم اما اگر چون زیرا پس پیش روی زیر " +
   "بین هر چه کی کجا چرا چگونه کدام آن‌ها این‌ها ما شما او من تو ایشان خود " +
   "دیگر بسیار کم بیش خیلی همان همین چند اول دوم سوم باید شاید توان می‌توان " +
   "دارد دارند داشت داشتند کند کنم کنی کنیم کنید شود شوم شوی شویم").split(" "),
);

/** Normalise Arabic/Persian variants so term counting is not split by ي/ی etc. */
export function normalizeText(s: string): string {
  return s
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ة/g, "ه")
    .replace(/[ً-ٰٟ]/g, "") // Arabic diacritics
    .replace(/‌/g, " ") // ZWNJ -> space for tokenising
    .toLowerCase();
}

export function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(/[^a-z0-9\u0600-\u06FF]+/i)
    .filter((w) => w.length >= 3 && !EN_STOP.has(w) && !FA_STOP.has(w) && !/^\d+$/.test(w));
}

export function termFrequencies(text: string): Map<string, number> {
  const freq = new Map<string, number>();
  for (const w of tokenize(text)) freq.set(w, (freq.get(w) ?? 0) + 1);
  return freq;
}

/* ---------------- sentence splitting ---------------- */

/**
 * Split into sentences. Handles Latin (. ! ?) and Persian/Arabic (؟ ۔ …)
 * terminators, and PDF text-extraction line breaks. Very short fragments
 * (page numbers, headers) are dropped.
 */
export function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const parts = clean.match(/[^.!?؟۔…]+[.!?؟۔…]+["'»”)]*|[^.!?؟۔…]+$/g) ?? [clean];
  return parts
    .map((s) => s.trim())
    .filter((s) => tokenize(s).length >= 4);
}

/* ---------------- extractive summary ---------------- */

export interface SummaryResult {
  sentences: string[];
  /** How many candidate sentences the summary was picked from. */
  sourceSentences: number;
}

/**
 * Rank sentences by the summed frequency of their content terms
 * (normalised by length so long sentences do not always win), keep the
 * best `maxSentences`, and return them in original reading order.
 */
export function summarize(text: string, maxSentences = 5): SummaryResult {
  const sentences = splitSentences(text);
  if (sentences.length <= maxSentences) {
    return { sentences, sourceSentences: sentences.length };
  }
  const freq = termFrequencies(text);
  const scored = sentences.map((s, i) => {
    const words = tokenize(s);
    const score = words.reduce((a, w) => a + (freq.get(w) ?? 0), 0) /
      Math.max(1, Math.sqrt(words.length));
    // Mild position bias: lead sentences of a page/section matter.
    const positionBoost = i === 0 ? 1.15 : i === 1 ? 1.05 : 1;
    return { s, i, score: score * positionBoost };
  });
  const picked = [...scored]
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
  return { sentences: picked, sourceSentences: sentences.length };
}

/* ---------------- key concepts ---------------- */

/**
 * Frequent content terms (plus frequent bigrams, which are usually the
 * real concepts: "reading comfort", «استراحت چشم»), each with a context
 * sentence. Bigrams are listed first when they repeat.
 */
export function keyConcepts(text: string, limit = 12): KeyConcept[] {
  const sentences = splitSentences(text);
  const contextFor = (term: string): string =>
    sentences.find((s) => normalizeText(s).includes(term)) ?? "";

  const words = tokenize(text);
  const unigrams = new Map<string, number>();
  const bigrams = new Map<string, number>();
  words.forEach((w, i) => {
    unigrams.set(w, (unigrams.get(w) ?? 0) + 1);
    if (i + 1 < words.length) {
      const bg = `${w} ${words[i + 1]}`;
      bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
    }
  });

  const out: KeyConcept[] = [];
  const usedWords = new Set<string>();
  for (const [term, count] of [...bigrams].sort((a, b) => b[1] - a[1])) {
    if (count < 2 || out.length >= Math.ceil(limit / 2)) break;
    out.push({ term, count, context: contextFor(term) });
    term.split(" ").forEach((w) => usedWords.add(w));
  }
  for (const [term, count] of [...unigrams].sort((a, b) => b[1] - a[1])) {
    if (out.length >= limit) break;
    if (usedWords.has(term) && count < 3) continue;
    out.push({ term, count, context: contextFor(term) });
  }
  return out.slice(0, limit);
}

/* ---------------- flashcards ---------------- */

export interface FlashcardInput {
  text: string;
  source: string;
  page: number;
}

/**
 * Generate flashcards from passages (selection / highlights).
 * Strategy per passage:
 *  - "Term: definition" / "Term — definition" / «اصطلاح: تعریف» pattern ->
 *    front = term, back = definition.
 *  - Otherwise the most frequent key term is blanked out of its sentence
 *    (cloze), front = cloze sentence, back = term + full sentence.
 *  - Short passages with no key term become front = "Recall (page N)",
 *    back = the passage itself.
 * Duplicate fronts are removed.
 */
export function generateFlashcards(
  inputs: FlashcardInput[],
  makeId: () => string = () => Math.random().toString(36).slice(2),
  now: number = Date.now(),
): Flashcard[] {
  const cards: Flashcard[] = [];
  const seen = new Set<string>();
  const push = (front: string, back: string, input: FlashcardInput) => {
    const key = normalizeText(front).trim();
    if (!front.trim() || !back.trim() || seen.has(key)) return;
    seen.add(key);
    cards.push({
      id: makeId(), front: front.trim(), back: back.trim(),
      source: input.source, page: input.page, createdAt: now,
      known: 0, unknown: 0, lastReviewed: null,
    });
  };

  for (const input of inputs) {
    const text = input.text.replace(/\s+/g, " ").trim();
    if (text.length < 12) continue;

    const def = /^([^:：—–-]{2,60})[:：—–-]\s*(.{12,})$/.exec(text);
    if (def && tokenize(def[1]).length <= 6) {
      push(def[1], def[2], input);
      continue;
    }

    const sentences = splitSentences(text);
    const concepts = keyConcepts(text, 6);
    let made = 0;
    const maxCards = text.length < 160 ? 1 : 3;
    for (const concept of concepts) {
      if (made >= maxCards) break;
      const sentence = sentences.find((s) =>
        normalizeText(s).includes(concept.term.split(" ")[0]));
      if (!sentence) continue;
      // Blank the first case-insensitive occurrence of the term's head word
      // (full bigram blanking is brittle with PDF extraction spacing).
      const head = concept.term.split(" ")[0];
      const idx = normalizeText(sentence).indexOf(head);
      if (idx < 0) continue;
      const cloze = `${sentence.slice(0, idx)}____${sentence.slice(idx + head.length)}`;
      push(cloze, `${concept.term}\n\n${sentence}`, input);
      made++;
    }
    if (made === 0) {
      push(`Recall — ${input.source}, page ${input.page}`, text, input);
    }
  }
  return cards;
}

export function flashcardsToMarkdown(cards: Flashcard[]): string {
  const lines = ["# Flashcards", ""];
  if (!cards.length) lines.push("_No flashcards yet._", "");
  for (const c of cards) {
    lines.push(`## ${c.front.replace(/\n+/g, " ")}`, "", c.back, "",
      `_${c.source} — page ${c.page} · known ${c.known} · unknown ${c.unknown}_`, "");
  }
  return lines.join("\n");
}

/** Anki-compatible TSV: front \t back \t tags. Newlines become <br>. */
export function flashcardsToAnkiTsv(cards: Flashcard[]): string {
  const cell = (s: string) => s.replace(/\t/g, " ").replace(/\r?\n/g, "<br>");
  return cards
    .map((c) => `${cell(c.front)}\t${cell(c.back)}\teye-comfort page-${c.page}`)
    .join("\n") + (cards.length ? "\n" : "");
}

/* ---------------- notes / highlights search ---------------- */

export interface SearchableDoc {
  docId: string;
  name: string;
  notes: Record<string, string>;
  highlights: { page: number; text: string }[];
}

export interface NoteHit {
  docId: string;
  docName: string;
  page: number;
  kind: "note" | "highlight";
  snippet: string;
}

/** Case/diacritic-insensitive search across every known document's notes
 *  and highlights. Pure function — the caller loads the doc states. */
export function searchNotes(docs: SearchableDoc[], query: string, limit = 100): NoteHit[] {
  const q = normalizeText(query.trim());
  if (q.length < 2) return [];
  const hits: NoteHit[] = [];
  const snippet = (text: string): string => {
    const idx = normalizeText(text).indexOf(q);
    if (idx < 0) return text.slice(0, 120);
    const start = Math.max(0, idx - 40);
    return `${start > 0 ? "…" : ""}${text.slice(start, idx + q.length + 60)}…`;
  };
  for (const doc of docs) {
    for (const [page, note] of Object.entries(doc.notes)) {
      if (note.trim() && normalizeText(note).includes(q)) {
        hits.push({ docId: doc.docId, docName: doc.name, page: Number(page),
          kind: "note", snippet: snippet(note) });
      }
    }
    for (const hl of doc.highlights) {
      if (hl.text && normalizeText(hl.text).includes(q)) {
        hits.push({ docId: doc.docId, docName: doc.name, page: hl.page,
          kind: "highlight", snippet: snippet(hl.text) });
      }
    }
    if (hits.length >= limit) break;
  }
  return hits.slice(0, limit);
}
