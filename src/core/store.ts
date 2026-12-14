/** Single application state container plus change notifications. */

import type { PDFDocumentProxy } from "pdfjs-dist";
import { api } from "./bridge";
import type { AppInfo } from "./bridge";
import { DEFAULT_SETTINGS } from "./types";
import type { ComfortLog } from "./comfort";
import type {
  Bookmark, DocMarks, DocumentRecord, Flashcard, Highlight, Marker, MarkerKind, Note,
  Settings, StatsSummary, Stroke, StudyHit,
} from "./types";
import { debounce, todayLocal, uid } from "./utils";
import { sameCoverage } from "./geometry";

export type PanelName = "pages" | "contents" | "highlights" | "notes" | "cards" | "stats" | "library" | "search";
export type Tool = "none" | "pen" | "highlighter" | "eraser";

export interface TocNode { title: string; page: number | null; items: TocNode[] }

export interface OpenDoc {
  record: DocumentRecord;
  pdf: PDFDocumentProxy;
  bytes: ArrayBuffer;
  marks: DocMarks;
  page: number;
  numPages: number;
  toc: TocNode[];
  ocr: Map<number, string>;
  /** Per-tab zoom, restored when the tab becomes active again. */
  zoomMode: "width" | "page" | "custom";
  zoomScale: number;
}

export interface SelectionState {
  text: string;
  rects: import("./types").Rect[];
  page: number;
  parts: { page: number; rects: import("./types").Rect[]; text: string }[];
  anchor: { left: number; top: number; width: number };
}

export interface UiState {
  panel: PanelName;
  panelOpen: boolean;
  drawer: boolean;
  drawerTab: string;
  tool: Tool;
  focus: boolean;
  findOpen: boolean;
  zoomMode: "width" | "page" | "custom";
}

type Channel =
  | "settings" | "docs" | "doc" | "marks" | "page" | "cards" | "stats" | "ui" | "toc"
  | "find" | "study";

const listeners = new Map<Channel, Set<() => void>>();

export function on(channel: Channel, handler: () => void): () => void {
  const set = listeners.get(channel) ?? new Set();
  set.add(handler);
  listeners.set(channel, set);
  return () => set.delete(handler);
}

export function emit(...channels: Channel[]): void {
  for (const channel of channels) {
    listeners.get(channel)?.forEach((handler) => {
      try {
        handler();
      } catch (error) {
        console.error(`listener for ${channel} failed`, error);
      }
    });
  }
}

export const state = {
  settings: { ...DEFAULT_SETTINGS } as Settings,
  docs: [] as DocumentRecord[],
  doc: null as OpenDoc | null,
  /** Every open document, in tab order. `doc` is the active one. */
  tabs: [] as OpenDoc[],
  cards: [] as Flashcard[],
  stats: null as StatsSummary | null,
  appInfo: { version: "", dataDir: "", database: "", backups: "", startupNotice: null } as AppInfo,
  viewerScale: 1,
  brushColor: "#d64545",
  brushWidth: 3,
  brushOpacity: 0.9,
  selection: null as SelectionState | null,
  findQuery: "",
  findResults: [] as { page: number; snippet: string; count: number }[],
  allQuery: "",
  allHits: [] as StudyHit[],
  studyTitle: "",
  studyHtml: "",
  pendingQuote: null as string | null,
  ui: {
    panel: "pages",
    panelOpen: true,
    drawer: false,
    drawerTab: "appearance",
    tool: "none",
    focus: false,
    findOpen: false,
    zoomMode: "width",
  } as UiState,
};

/* ---------------- durable write queue ---------------- */

type WriteJob = { label: string; run: () => Promise<unknown>; done: (ok: boolean) => void };
const writeQueue: WriteJob[] = [];
let writing = false;
let onPersistError: (label: string, error: unknown) => void = () => {};
export const persistState = { failed: 0, pending: 0 };

export function setPersistErrorHandler(handler: (label: string, error: unknown) => void): void {
  onPersistError = handler;
}

/**
 * Every user-data write goes through this queue.
 *  - Writes run strictly in order (a save followed by a delete of the same row
 *    can never be reordered by the IPC layer).
 *  - A failing write is retried with back-off; if it still fails the user is
 *    told, instead of the change silently living only in memory.
 */
export function persist(label: string, run: () => Promise<unknown>): Promise<boolean> {
  return new Promise((resolve) => {
    writeQueue.push({ label, run, done: resolve });
    persistState.pending = writeQueue.length;
    void drain();
  });
}

async function drain(): Promise<void> {
  if (writing) return;
  writing = true;
  try {
    for (let job = writeQueue.shift(); job; job = writeQueue.shift()) {
      persistState.pending = writeQueue.length + 1;
      let ok = false;
      let lastError: unknown;
      for (const wait of [0, 300, 1200]) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        try {
          await job.run();
          ok = true;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!ok) {
        persistState.failed += 1;
        console.error(`write failed: ${job.label}`, lastError);
        onPersistError(job.label, lastError);
      }
      job.done(ok);
    }
  } finally {
    writing = false;
    persistState.pending = 0;
  }
}

/** Resolves when every queued write has finished. */
export async function flushWrites(): Promise<void> {
  while (writing || writeQueue.length) await new Promise((r) => setTimeout(r, 20));
}

const persistSettings = debounce(() => {
  void persist("saveSettings", () => api.saveSettings(state.settings));
}, 350);

/** Settings changed in the last moments must not be lost on close or hide. */
export function flushSettings(): void {
  persistSettings.flush();
}

/**
 * Record the comfort counters without re-applying themes or re-rendering the
 * page: they change every second and are not a user preference.
 */
export function setComfortLog(log: ComfortLog): void {
  state.settings = { ...state.settings, comfortLog: log };
  persistSettings();
}

export async function initStore(): Promise<void> {
  const [settings, docs, cards, appInfo] = await Promise.all([
    api.loadSettings(),
    api.listDocuments(),
    api.listFlashcards(null),
    api.appInfo(),
  ]);
  state.settings = { ...DEFAULT_SETTINGS, ...settings };
  state.docs = docs;
  state.cards = cards;
  state.appInfo = appInfo;
  emit("settings", "docs", "cards");
}

export function updateSettings(patch: Partial<Settings>): void {
  state.settings = { ...state.settings, ...patch };
  persistSettings();
  emit("settings");
}

export async function refreshDocs(): Promise<void> {
  state.docs = await api.listDocuments();
  emit("docs");
}

export async function refreshCards(): Promise<void> {
  state.cards = await api.listFlashcards(null);
  emit("cards");
}

export async function refreshStats(): Promise<void> {
  state.stats = await api.statsSummary(todayLocal(), 7);
  emit("stats");
}

export function setDoc(doc: OpenDoc | null): void {
  state.doc = doc;
  emit("doc", "marks", "page", "toc");
}

/* ---------------- tabs ---------------- */

export function tabById(id: string): OpenDoc | null {
  return state.tabs.find((tab) => tab.record.id === id) ?? null;
}

/** Add a document as a tab (replacing a stale tab for the same file). */
export function addTab(doc: OpenDoc): void {
  const index = state.tabs.findIndex((tab) => tab.record.id === doc.record.id);
  if (index >= 0) state.tabs[index] = doc;
  else state.tabs = [...state.tabs, doc];
}

/**
 * Remove a tab. Returns the tab that should become active when the removed
 * one was active (the neighbour that slides into its place), else null.
 */
export function removeTab(id: string): OpenDoc | null {
  const index = state.tabs.findIndex((tab) => tab.record.id === id);
  if (index < 0) return null;
  const wasActive = state.doc?.record.id === id;
  state.tabs = state.tabs.filter((tab) => tab.record.id !== id);
  if (!wasActive) return null;
  return state.tabs[Math.min(index, state.tabs.length - 1)] ?? null;
}

export function setUi(patch: Partial<UiState>): void {
  state.ui = { ...state.ui, ...patch };
  emit("ui");
}

export function setPage(page: number): void {
  const doc = state.doc;
  if (!doc) return;
  const next = Math.min(Math.max(1, Math.round(page)), doc.numPages);
  if (next === doc.page) return;
  doc.page = next;
  emit("page");
}

export function setTool(tool: Tool): void {
  setUi({ tool });
}

/* ---------------- mark helpers (write-through) ---------------- */

function marks(): DocMarks | null {
  return state.doc?.marks ?? null;
}

export function addHighlight(input: { page: number; color: string; text: string; rects: Highlight["rects"]; note?: string }): Highlight | null {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return null;
  const now = Date.now();
  // Highlighting the same passage again recolours it instead of stacking a duplicate.
  const twin = bucket.highlights.find((h) => h.page === input.page && sameCoverage(h.rects, input.rects));
  if (twin) {
    twin.color = input.color;
    twin.updatedAt = now;
    void persist("saveHighlight", () => api.saveHighlight(twin));
    emit("marks");
    return twin;
  }
  const highlight: Highlight = {
    id: uid(),
    docId: doc.record.id,
    page: input.page,
    color: input.color,
    text: input.text,
    rects: input.rects,
    note: input.note ?? null,
    createdAt: now,
    updatedAt: now,
  };
  bucket.highlights = [...bucket.highlights, highlight];
  void persist("saveHighlight", () => api.saveHighlight(highlight));
  emit("marks");
  return highlight;
}

export function removeHighlight(id: string): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.highlights = bucket.highlights.filter((h) => h.id !== id);
  void persist("deleteHighlight", () => api.deleteHighlight(id));
  emit("marks");
}

export function updateHighlightNote(id: string, note: string): void {
  const bucket = marks();
  if (!bucket) return;
  const highlight = bucket.highlights.find((h) => h.id === id);
  if (!highlight) return;
  highlight.note = note;
  highlight.updatedAt = Date.now();
  void persist("saveHighlight", () => api.saveHighlight(highlight));
  emit("marks");
}

export function addStroke(stroke: Stroke): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.strokes = [...bucket.strokes, stroke];
  void persist("saveStroke", () => api.saveStroke(stroke));
  emit("marks");
}

export function removeStroke(id: string): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.strokes = bucket.strokes.filter((s) => s.id !== id);
  void persist("deleteStroke", () => api.deleteStroke(id));
  emit("marks");
}

export function clearPageInk(page: number): void {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return;
  bucket.strokes = bucket.strokes.filter((s) => s.page !== page);
  void persist("clearPageStrokes", () => api.clearPageStrokes(doc.record.id, page));
  emit("marks");
}

export function addNote(input: { page: number; body: string; quote?: string | null }): Note | null {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return null;
  const now = Date.now();
  const note: Note = {
    id: uid(),
    docId: doc.record.id,
    page: input.page,
    body: input.body,
    quote: input.quote ?? null,
    color: null,
    createdAt: now,
    updatedAt: now,
  };
  bucket.notes = [...bucket.notes, note];
  void persist("saveNote", () => api.saveNote(note));
  emit("marks");
  return note;
}

export function updateNote(id: string, body: string): void {
  const bucket = marks();
  if (!bucket) return;
  const note = bucket.notes.find((n) => n.id === id);
  if (!note) return;
  note.body = body;
  note.updatedAt = Date.now();
  void persist("saveNote", () => api.saveNote(note));
  emit("marks");
}

export function removeNote(id: string): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.notes = bucket.notes.filter((n) => n.id !== id);
  void persist("deleteNote", () => api.deleteNote(id));
  emit("marks");
}

/* -- re-insertion of previously removed marks (used by undo / redo) -- */

export function restoreStrokes(strokes: Stroke[]): void {
  const bucket = marks();
  if (!bucket || !strokes.length) return;
  const have = new Set(bucket.strokes.map((s) => s.id));
  const fresh = strokes.filter((s) => !have.has(s.id));
  bucket.strokes = [...bucket.strokes, ...fresh];
  for (const stroke of fresh) void persist("saveStroke", () => api.saveStroke(stroke));
  emit("marks");
}

export function removeStrokes(ids: string[]): void {
  const bucket = marks();
  if (!bucket || !ids.length) return;
  const gone = new Set(ids);
  bucket.strokes = bucket.strokes.filter((s) => !gone.has(s.id));
  for (const id of ids) void persist("deleteStroke", () => api.deleteStroke(id));
  emit("marks");
}

export function restoreHighlight(highlight: Highlight): void {
  const bucket = marks();
  if (!bucket || bucket.highlights.some((h) => h.id === highlight.id)) return;
  bucket.highlights = [...bucket.highlights, highlight];
  void persist("saveHighlight", () => api.saveHighlight(highlight));
  emit("marks");
}

export function setHighlightColor(id: string, color: string): void {
  const bucket = marks();
  const highlight = bucket?.highlights.find((h) => h.id === id);
  if (!highlight) return;
  highlight.color = color;
  highlight.updatedAt = Date.now();
  void persist("saveHighlight", () => api.saveHighlight(highlight));
  emit("marks");
}

export function restoreNote(note: Note): void {
  const bucket = marks();
  if (!bucket || bucket.notes.some((n) => n.id === note.id)) return;
  bucket.notes = [...bucket.notes, note];
  void persist("saveNote", () => api.saveNote(note));
  emit("marks");
}

export async function toggleMarker(kind: MarkerKind): Promise<boolean> {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return false;
  const page = doc.page;
  const now = Date.now();
  const id = uid();
  const exists = bucket.markers.some((m) => m.page === page && m.kind === kind);
  bucket.markers = exists
    ? bucket.markers.filter((m) => !(m.page === page && m.kind === kind))
    : [...bucket.markers, { id, docId: doc.record.id, page, kind, createdAt: now } as Marker];
  emit("marks");
  await persist("toggleMarker", () => api.toggleMarker(doc.record.id, page, kind, id, now));
  return !exists;
}

export async function toggleBookmark(page = state.doc?.page ?? 1, label = ""): Promise<boolean> {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return false;
  const now = Date.now();
  const id = uid();
  const exists = bucket.bookmarks.some((b) => b.page === page);
  bucket.bookmarks = exists
    ? bucket.bookmarks.filter((b) => b.page !== page)
    : [...bucket.bookmarks, { id, docId: doc.record.id, page, label, createdAt: now } as Bookmark];
  emit("marks");
  await persist("toggleBookmark", () => api.toggleBookmark(doc.record.id, page, label, id, now));
  return !exists;
}

export function marksFor(page: number): { highlights: Highlight[]; strokes: Stroke[]; notes: Note[]; markers: Marker[] } {
  const bucket = state.doc?.marks;
  if (!bucket) return { highlights: [], strokes: [], notes: [], markers: [] };
  return {
    highlights: bucket.highlights.filter((h) => h.page === page),
    strokes: bucket.strokes.filter((s) => s.page === page),
    notes: bucket.notes.filter((n) => n.page === page),
    markers: bucket.markers.filter((m) => m.page === page),
  };
}

export function progressOf(record: DocumentRecord): number {
  if (!record.numPages) return 0;
  return Math.min(100, Math.round((record.lastPage / record.numPages) * 100));
}
