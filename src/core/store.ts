/** Single application state container plus change notifications. */

import type { PDFDocumentProxy } from "pdfjs-dist";
import { api } from "./bridge";
import { DEFAULT_SETTINGS } from "./types";
import type {
  Bookmark, DocMarks, DocumentRecord, Flashcard, Highlight, Marker, MarkerKind, Note,
  Settings, StatsSummary, Stroke, StudyHit,
} from "./types";
import { debounce, todayLocal, uid } from "./utils";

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
}

export interface SelectionState {
  text: string;
  rects: import("./types").Rect[];
  page: number;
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
  cards: [] as Flashcard[],
  stats: null as StatsSummary | null,
  appInfo: { version: "", dataDir: "", database: "" },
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

const persistSettings = debounce(() => {
  void api.saveSettings(state.settings).catch((error) => console.error("settings save failed", error));
}, 350);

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

export function addHighlight(input: { color: string; text: string; rects: Highlight["rects"]; note?: string }): Highlight | null {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return null;
  const now = Date.now();
  const highlight: Highlight = {
    id: uid(),
    docId: doc.record.id,
    page: doc.page,
    color: input.color,
    text: input.text,
    rects: input.rects,
    note: input.note ?? null,
    createdAt: now,
    updatedAt: now,
  };
  bucket.highlights = [...bucket.highlights, highlight];
  void api.saveHighlight(highlight);
  emit("marks");
  return highlight;
}

export function removeHighlight(id: string): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.highlights = bucket.highlights.filter((h) => h.id !== id);
  void api.deleteHighlight(id);
  emit("marks");
}

export function updateHighlightNote(id: string, note: string): void {
  const bucket = marks();
  if (!bucket) return;
  const highlight = bucket.highlights.find((h) => h.id === id);
  if (!highlight) return;
  highlight.note = note;
  highlight.updatedAt = Date.now();
  void api.saveHighlight(highlight);
  emit("marks");
}

export function addStroke(stroke: Stroke): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.strokes = [...bucket.strokes, stroke];
  void api.saveStroke(stroke);
  emit("marks");
}

export function removeStroke(id: string): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.strokes = bucket.strokes.filter((s) => s.id !== id);
  void api.deleteStroke(id);
  emit("marks");
}

export function clearPageInk(page: number): void {
  const doc = state.doc;
  const bucket = marks();
  if (!doc || !bucket) return;
  bucket.strokes = bucket.strokes.filter((s) => s.page !== page);
  void api.clearPageStrokes(doc.record.id, page);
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
  void api.saveNote(note);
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
  void api.saveNote(note);
  emit("marks");
}

export function removeNote(id: string): void {
  const bucket = marks();
  if (!bucket) return;
  bucket.notes = bucket.notes.filter((n) => n.id !== id);
  void api.deleteNote(id);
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
  try {
    await api.toggleMarker(doc.record.id, page, kind, id, now);
  } catch (error) {
    console.error("marker toggle failed", error);
  }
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
  try {
    await api.toggleBookmark(doc.record.id, page, label, id, now);
  } catch (error) {
    console.error("bookmark toggle failed", error);
  }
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
