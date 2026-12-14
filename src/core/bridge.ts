/**
 * One typed boundary to persistence.
 *
 * Inside Tauri every call goes to a Rust command (SQLite). In a plain browser
 * (`npm run dev`, automated UI tests) the same API is served by a small
 * localStorage implementation so the interface stays fully usable.
 */

import { fold } from "./textfold";
import { migrateSettings } from "./types";
import type {
  DocHit, DocMarks, DocumentRecord, Flashcard, Highlight, Note, Session,
  Settings, StatsSummary, Stroke, StudyHit,
} from "./types";

export interface OpenedFile { path: string; title: string; sizeBytes: number }
export interface AppInfo { version: string; dataDir: string; database: string; backups?: string; startupNotice?: string | null }

export interface Bridge {
  readonly kind: "tauri" | "web";
  appInfo(): Promise<AppInfo>;
  /** PDF this process was launched with (command line / "Open with"), once. */
  launchFile(): Promise<string | null>;
  pickPdf(): Promise<string | null>;
  readDocument(path: string): Promise<ArrayBuffer>;
  inspectDocument(path: string): Promise<OpenedFile>;
  registerDocument(input: { path: string; title: string; numPages: number; sizeBytes: number; now: number }): Promise<DocumentRecord>;
  listDocuments(): Promise<DocumentRecord[]>;
  documentPath(docId: string): Promise<string | null>;
  saveProgress(docId: string, page: number, now: number): Promise<void>;
  addReadSeconds(docId: string, seconds: number): Promise<void>;
  setFavorite(docId: string, favorite: boolean): Promise<void>;
  removeDocument(docId: string): Promise<void>;
  loadSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  loadMarks(docId: string): Promise<DocMarks>;
  saveHighlight(highlight: Highlight): Promise<void>;
  deleteHighlight(id: string): Promise<void>;
  saveStroke(stroke: Stroke): Promise<void>;
  deleteStroke(id: string): Promise<void>;
  clearPageStrokes(docId: string, page: number): Promise<void>;
  saveNote(note: Note): Promise<void>;
  deleteNote(id: string): Promise<void>;
  toggleMarker(docId: string, page: number, kind: string, id: string, now: number): Promise<boolean>;
  toggleBookmark(docId: string, page: number, label: string, id: string, now: number): Promise<boolean>;
  searchDoc(docId: string, query: string): Promise<DocHit[]>;
  searchAll(query: string, limit: number): Promise<StudyHit[]>;
  listFlashcards(docId?: string | null): Promise<Flashcard[]>;
  saveFlashcard(card: Flashcard): Promise<void>;
  deleteFlashcard(id: string): Promise<void>;
  gradeFlashcard(id: string, known: boolean, now: number): Promise<void>;
  recordSession(session: Session): Promise<void>;
  statsSummary(today: string, windowDays: number): Promise<StatsSummary>;
  /** Ask where to save, then write. Returns the chosen path, or null if cancelled. */
  saveFile(defaultName: string, data: string | Uint8Array, kind: "text" | "binary"): Promise<string | null>;
}

export const inTauri = (): boolean =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
let cachedInvoke: Invoke | null = null;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!cachedInvoke) {
    const mod = await import("@tauri-apps/api/core");
    cachedInvoke = mod.invoke as Invoke;
  }
  return cachedInvoke<T>(cmd, args);
}

function toArrayBuffer(raw: unknown): ArrayBuffer {
  if (raw instanceof ArrayBuffer) return raw;
  if (ArrayBuffer.isView(raw)) {
    const view = raw as Uint8Array;
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
  }
  if (Array.isArray(raw)) return new Uint8Array(raw as number[]).buffer;
  if (typeof raw === "string") {
    // Defensive: a JSON-array response would arrive as text.
    return new Uint8Array(JSON.parse(raw) as number[]).buffer;
  }
  throw new Error("Unexpected binary response from the core");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const tauriBridge: Bridge = {
  kind: "tauri",
  appInfo: () => call<AppInfo>("app_info"),
  launchFile: () => call<string | null>("launch_file"),
  pickPdf: () => call<string | null>("pick_pdf"),
  readDocument: async (path) => toArrayBuffer(await call<unknown>("read_document", { path })),
  inspectDocument: (path) => call<OpenedFile>("inspect_document", { path }),
  registerDocument: (input) =>
    call<DocumentRecord>("register_document", {
      path: input.path,
      title: input.title,
      numPages: input.numPages,
      sizeBytes: input.sizeBytes,
      now: input.now,
    }),
  listDocuments: () => call<DocumentRecord[]>("list_documents"),
  documentPath: (docId) => call<string | null>("document_path", { docId }),
  saveProgress: (docId, page, now) => call<void>("save_progress", { docId, page, now }),
  addReadSeconds: (docId, seconds) => call<void>("add_read_seconds", { docId, seconds }),
  setFavorite: (docId, favorite) => call<void>("set_favorite", { docId, favorite }),
  removeDocument: (docId) => call<void>("remove_document", { docId }),
  loadSettings: async () => {
    const { settings, migrated } = migrateSettings(await call<Partial<Settings>>("load_settings"));
    if (migrated) void call<void>("save_settings", { settings }).catch(() => {});
    return settings;
  },
  saveSettings: (settings) => call<void>("save_settings", { settings }),
  loadMarks: (docId) => call<DocMarks>("load_marks", { docId }),
  saveHighlight: (highlight) => call<void>("save_highlight", { highlight }),
  deleteHighlight: (id) => call<void>("delete_highlight", { id }),
  saveStroke: (stroke) => call<void>("save_stroke", { stroke }),
  deleteStroke: (id) => call<void>("delete_stroke", { id }),
  clearPageStrokes: (docId, page) => call<void>("clear_page_strokes", { docId, page }),
  saveNote: (note) => call<void>("save_note", { note }),
  deleteNote: (id) => call<void>("delete_note", { id }),
  toggleMarker: (docId, page, kind, id, now) =>
    call<boolean>("toggle_marker", { docId, page, kind, id, now }),
  toggleBookmark: (docId, page, label, id, now) =>
    call<boolean>("toggle_bookmark", { docId, page, label, id, now }),
  searchDoc: (docId, query) => call<DocHit[]>("search_doc", { docId, query }),
  searchAll: (query, limit) => call<StudyHit[]>("search_all", { query, limit }),
  listFlashcards: (docId) => call<Flashcard[]>("list_flashcards", { docId: docId ?? null }),
  saveFlashcard: (card) => call<void>("save_flashcard", { card }),
  deleteFlashcard: (id) => call<void>("delete_flashcard", { id }),
  gradeFlashcard: (id, known, now) => call<void>("grade_flashcard", { id, known, now }),
  recordSession: (session) => call<void>("record_session", { session }),
  statsSummary: (today, windowDays) => call<StatsSummary>("stats_summary", { today, windowDays }),
  saveFile: async (defaultName, data, kind) => {
    const path = await call<string | null>("pick_save_path", { defaultName });
    if (!path) return null;
    if (kind === "binary") {
      const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
      await call<number>("save_bytes", { path, dataBase64: toBase64(bytes) });
    } else {
      const text = typeof data === "string" ? data : new TextDecoder().decode(data);
      await call<void>("save_text_file", { path, contents: text });
    }
    return path;
  },
};

/* ---------------- browser fallback ---------------- */

const LS = {
  settings: "lumen.settings",
  docs: "lumen.documents",
  cards: "lumen.flashcards",
  sessions: "lumen.sessions",
  marks: (docId: string) => `lumen.marks.${docId}`,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota exceeded: the browser fallback is best-effort only */
  }
}

const emptyMarks = (): DocMarks => ({ highlights: [], strokes: [], notes: [], markers: [], bookmarks: [] });

function webDocId(path: string): string {
  let hash = 2166136261;
  for (let i = 0; i < path.length; i += 1) {
    hash ^= path.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const webBridge: Bridge = {
  kind: "web",
  appInfo: async () => ({ version: "web-preview", dataDir: "localStorage", database: "localStorage" }),
  launchFile: async () => null,
  pickPdf: async () => null, // the web preview uses the file input instead
  readDocument: async () => {
    throw new Error("Reopening files from disk needs the desktop app");
  },
  inspectDocument: async (path) => ({ path, title: path.split("/").pop() ?? path, sizeBytes: 0 }),
  registerDocument: async (input) => {
    const docs = readJson<DocumentRecord[]>(LS.docs, []);
    const id = webDocId(input.path);
    const existing = docs.find((d) => d.id === id);
    const record: DocumentRecord = {
      id,
      path: input.path,
      title: input.title,
      numPages: input.numPages,
      sizeBytes: input.sizeBytes,
      addedAt: existing?.addedAt ?? input.now,
      lastOpenedAt: input.now,
      lastPage: existing?.lastPage ?? 1,
      readSeconds: existing?.readSeconds ?? 0,
      favorite: existing?.favorite ?? false,
    };
    writeJson(LS.docs, [record, ...docs.filter((d) => d.id !== id)]);
    return record;
  },
  listDocuments: async () => readJson<DocumentRecord[]>(LS.docs, []),
  documentPath: async (docId) => readJson<DocumentRecord[]>(LS.docs, []).find((d) => d.id === docId)?.path ?? null,
  saveProgress: async (docId, page, now) => {
    const docs = readJson<DocumentRecord[]>(LS.docs, []).map((d) =>
      d.id === docId ? { ...d, lastPage: page, lastOpenedAt: now } : d);
    writeJson(LS.docs, docs);
  },
  addReadSeconds: async (docId, seconds) => {
    const docs = readJson<DocumentRecord[]>(LS.docs, []).map((d) =>
      d.id === docId ? { ...d, readSeconds: d.readSeconds + Math.max(0, seconds) } : d);
    writeJson(LS.docs, docs);
  },
  setFavorite: async (docId, favorite) => {
    const docs = readJson<DocumentRecord[]>(LS.docs, []).map((d) =>
      d.id === docId ? { ...d, favorite } : d);
    writeJson(LS.docs, docs);
  },
  removeDocument: async (docId) => {
    writeJson(LS.docs, readJson<DocumentRecord[]>(LS.docs, []).filter((d) => d.id !== docId));
    localStorage.removeItem(LS.marks(docId));
  },
  loadSettings: async () => {
    const { settings, migrated } = migrateSettings(readJson<Partial<Settings>>(LS.settings, {}));
    if (migrated) writeJson(LS.settings, settings);
    return settings;
  },
  saveSettings: async (settings) => writeJson(LS.settings, settings),
  loadMarks: async (docId) => ({ ...emptyMarks(), ...readJson<Partial<DocMarks>>(LS.marks(docId), {}) }),
  saveHighlight: async (highlight) => {
    const marks = await webBridge.loadMarks(highlight.docId);
    marks.highlights = [...marks.highlights.filter((h) => h.id !== highlight.id), highlight];
    writeJson(LS.marks(highlight.docId), marks);
  },
  deleteHighlight: async (id) => {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("lumen.marks.")) continue;
      const marks = readJson<DocMarks>(key, emptyMarks());
      const next = marks.highlights.filter((h) => h.id !== id);
      if (next.length !== marks.highlights.length) writeJson(key, { ...marks, highlights: next });
    }
  },
  saveStroke: async (stroke) => {
    const marks = await webBridge.loadMarks(stroke.docId);
    marks.strokes = [...marks.strokes.filter((s) => s.id !== stroke.id), stroke];
    writeJson(LS.marks(stroke.docId), marks);
  },
  deleteStroke: async (id) => {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("lumen.marks.")) continue;
      const marks = readJson<DocMarks>(key, emptyMarks());
      const next = marks.strokes.filter((s) => s.id !== id);
      if (next.length !== marks.strokes.length) writeJson(key, { ...marks, strokes: next });
    }
  },
  clearPageStrokes: async (docId, page) => {
    const marks = await webBridge.loadMarks(docId);
    writeJson(LS.marks(docId), { ...marks, strokes: marks.strokes.filter((s) => s.page !== page) });
  },
  saveNote: async (note) => {
    const marks = await webBridge.loadMarks(note.docId);
    marks.notes = [...marks.notes.filter((n) => n.id !== note.id), note];
    writeJson(LS.marks(note.docId), marks);
  },
  deleteNote: async (id) => {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("lumen.marks.")) continue;
      const marks = readJson<DocMarks>(key, emptyMarks());
      const next = marks.notes.filter((n) => n.id !== id);
      if (next.length !== marks.notes.length) writeJson(key, { ...marks, notes: next });
    }
  },
  toggleMarker: async (docId, page, kind, id, now) => {
    const marks = await webBridge.loadMarks(docId);
    const existing = marks.markers.find((m) => m.page === page && m.kind === kind);
    if (existing) {
      marks.markers = marks.markers.filter((m) => m.id !== existing.id);
    } else {
      marks.markers = [...marks.markers, { id, docId, page, kind: kind as never, createdAt: now }];
    }
    writeJson(LS.marks(docId), marks);
    return !existing;
  },
  toggleBookmark: async (docId, page, label, id, now) => {
    const marks = await webBridge.loadMarks(docId);
    const existing = marks.bookmarks.find((b) => b.page === page);
    if (existing) {
      marks.bookmarks = marks.bookmarks.filter((b) => b.id !== existing.id);
    } else {
      marks.bookmarks = [...marks.bookmarks, { id, docId, page, label, createdAt: now }];
    }
    writeJson(LS.marks(docId), marks);
    return !existing;
  },
  searchDoc: async (docId, query) => {
    const marks = await webBridge.loadMarks(docId);
    const needle = fold(query);
    if (!needle) return [];
    const hits: DocHit[] = [];
    for (const h of marks.highlights) {
      if (fold(`${h.text} ${h.note ?? ""}`).includes(needle)) {
        hits.push({ kind: "highlight", page: h.page, snippet: h.text, color: h.color });
      }
    }
    for (const n of marks.notes) {
      if (fold(n.body).includes(needle)) hits.push({ kind: "note", page: n.page, snippet: n.body });
    }
    return hits.sort((a, b) => a.page - b.page);
  },
  searchAll: async (query, limit) => {
    const needle = fold(query);
    if (!needle) return [];
    const docs = readJson<DocumentRecord[]>(LS.docs, []);
    const hits: StudyHit[] = [];
    for (const doc of docs) {
      const marks = await webBridge.loadMarks(doc.id);
      for (const h of marks.highlights) {
        if (fold(h.text).includes(needle)) {
          hits.push({ kind: "highlight", docId: doc.id, docTitle: doc.title, page: h.page, snippet: h.text });
        }
      }
      for (const n of marks.notes) {
        if (fold(n.body).includes(needle)) {
          hits.push({ kind: "note", docId: doc.id, docTitle: doc.title, page: n.page, snippet: n.body });
        }
      }
    }
    for (const card of readJson<Flashcard[]>(LS.cards, [])) {
      if (fold(`${card.front} ${card.back}`).includes(needle)) {
        hits.push({ kind: "card", docId: card.docId ?? "", docTitle: card.source || "Flashcards", page: card.page ?? 0, snippet: card.front });
      }
    }
    return hits.slice(0, limit);
  },
  listFlashcards: async (docId) => {
    const cards = readJson<Flashcard[]>(LS.cards, []);
    return docId ? cards.filter((c) => c.docId === docId) : cards;
  },
  saveFlashcard: async (card) => {
    const cards = readJson<Flashcard[]>(LS.cards, []);
    writeJson(LS.cards, [...cards.filter((c) => c.id !== card.id), card]);
  },
  deleteFlashcard: async (id) => {
    writeJson(LS.cards, readJson<Flashcard[]>(LS.cards, []).filter((c) => c.id !== id));
  },
  gradeFlashcard: async (id, known, now) => {
    const cards = readJson<Flashcard[]>(LS.cards, []).map((c) =>
      c.id === id
        ? { ...c, known: c.known + (known ? 1 : 0), unknown: c.unknown + (known ? 0 : 1), lastReviewed: now }
        : c);
    writeJson(LS.cards, cards);
  },
  recordSession: async (session) => {
    const sessions = readJson<Session[]>(LS.sessions, []);
    writeJson(LS.sessions, [...sessions.filter((s) => s.id !== session.id), session]);
  },
  statsSummary: async (today, windowDays) => {
    const sessions = readJson<Session[]>(LS.sessions, []);
    const totalSeconds = sessions.reduce((a, s) => a + s.seconds, 0);
    const totalPages = sessions.reduce((a, s) => a + s.pages, 0);
    const todaySessions = sessions.filter((s) => s.day === today);
    const byDay = new Map<string, { seconds: number; pages: number }>();
    for (const s of sessions) {
      const entry = byDay.get(s.day) ?? { seconds: 0, pages: 0 };
      entry.seconds += s.seconds;
      entry.pages += s.pages;
      byDay.set(s.day, entry);
    }
    const days = [];
    for (let i = windowDays - 1; i >= 0; i -= 1) {
      const d = new Date(`${today}T12:00:00`);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const entry = byDay.get(key) ?? { seconds: 0, pages: 0 };
      days.push({ day: key, ...entry });
    }
    let streak = 0;
    const cursor = new Date(`${today}T12:00:00`);
    for (;;) {
      const key = cursor.toISOString().slice(0, 10);
      if ((byDay.get(key)?.seconds ?? 0) > 0) {
        streak += 1;
        cursor.setDate(cursor.getDate() - 1);
      } else if (streak === 0 && key === today) {
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }
    return {
      todaySeconds: todaySessions.reduce((a, s) => a + s.seconds, 0),
      todayPages: todaySessions.reduce((a, s) => a + s.pages, 0),
      totalSeconds,
      totalPages,
      streakDays: streak,
      avgSessionSeconds: sessions.length ? Math.round(totalSeconds / sessions.length) : 0,
      sessionsCount: sessions.length,
      days,
      recentSessions: [...sessions].sort((a, b) => b.startedAt - a.startedAt).slice(0, 12),
    };
  },
  saveFile: async (defaultName, data, kind) => {
    const blob = typeof data === "string"
      ? new Blob([data], { type: kind === "binary" ? "application/octet-stream" : "text/plain;charset=utf-8" })
      : new Blob([data as BlobPart], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    return defaultName;
  },
};

export const api: Bridge = inTauri() ? tauriBridge : webBridge;
