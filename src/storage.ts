/**
 * Local persistence (v0.3 storage abstraction).
 *
 * Inside the Tauri shell, settings and per-document state are stored in
 * SQLite through the Rust core commands `kv_get` / `kv_set`
 * (src-tauri/src/lib.rs). In a plain browser the identical JSON shapes are
 * kept in localStorage, so the same build runs and is testable in both.
 * The original PDF file is never modified.
 */
import { invoke, isTauri } from "@tauri-apps/api/core";

export const inTauri = (): boolean => {
  try { return isTauri(); } catch { return false; }
};

export interface HighlightRect { x: number; y: number; w: number; h: number } // page-relative, 0..1
export interface Highlight {
  id: string;
  page: number;
  color: string;
  text: string;
  rects: HighlightRect[];
  createdAt: number;
}

/** One freehand stroke. Points and width are page-relative (0..1 of page
 *  width/height), so strokes survive zoom changes and reopening. */
export interface Stroke {
  id: string;
  page: number;
  tool: "pen" | "highlighter";
  color: string;
  width: number; // fraction of page width
  opacity: number; // 0..1
  points: { x: number; y: number }[];
  createdAt: number;
}

export type MarkerKind = "important" | "question" | "review";
export interface PageMarker {
  id: string;
  page: number;
  kind: MarkerKind;
  createdAt: number;
}

export interface DocState {
  lastPage: number;
  bookmarks: number[];
  notes: Record<string, string>; // page number -> note text
  highlights: Highlight[];
  strokes: Stroke[];
  markers: PageMarker[];
  /** Distinct pages visited (v0.4, reading progress). */
  visitedPages: number[];
}

export interface Settings {
  theme: string;
  lang: "en" | "fa";
  brightness: number; // percent
  warmth: number; // 0..80, mapped to sepia
  contrast: number; // percent
  grayscale: boolean;
  breakIntervalMin: number;
  breakDurationSec: number;
  focusMinutes: number;
  // v0.3 custom theme + reading layout + ambient sound
  customBg: string;
  customText: string;
  customAccent: string;
  customContrast: number; // 40..100, text/background mix strength
  readingWidth: number; // percent of reader width used in fit-width
  ambient: "off" | "brown" | "rain";
  ambientVolume: number; // 0..1
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "warm-dark",
  lang: "en",
  brightness: 100,
  warmth: 0,
  contrast: 100,
  grayscale: false,
  breakIntervalMin: 20,
  breakDurationSec: 20,
  focusMinutes: 25,
  customBg: "#1b1712",
  customText: "#e8ddcb",
  customAccent: "#e0a458",
  customContrast: 100,
  readingWidth: 100,
  ambient: "off",
  ambientVolume: 0.25,
};

const SETTINGS_KEY = "ecpr:settings";
const docKey = (docId: string) => `ecpr:doc:${docId}`;

export async function kvGet(key: string): Promise<string | null> {
  if (inTauri()) {
    try { return await invoke<string | null>("kv_get", { key }); }
    catch (err) { console.warn("kv_get failed, falling back to localStorage", err); }
  }
  try { return localStorage.getItem(key); } catch { return null; }
}

export async function kvSet(key: string, value: string): Promise<void> {
  if (inTauri()) {
    try { await invoke("kv_set", { key, value }); return; }
    catch (err) { console.warn("kv_set failed, falling back to localStorage", err); }
  }
  try { localStorage.setItem(key, value); } catch { /* quota */ }
}

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await kvGet(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* corrupted storage -> defaults */ }
  return { ...DEFAULT_SETTINGS };
}

export function saveSettings(s: Settings): void {
  void kvSet(SETTINGS_KEY, JSON.stringify(s));
}

/** Stable-enough document identity without hashing the whole file. */
export function docIdFor(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export async function loadDocState(docId: string): Promise<DocState> {
  try {
    const raw = await kvGet(docKey(docId));
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        lastPage: parsed.lastPage ?? 1,
        bookmarks: parsed.bookmarks ?? [],
        notes: parsed.notes ?? {},
        highlights: parsed.highlights ?? [],
        strokes: parsed.strokes ?? [],
        markers: parsed.markers ?? [],
        visitedPages: Array.isArray(parsed.visitedPages) ? parsed.visitedPages : [],
      };
    }
  } catch { /* fall through */ }
  return { lastPage: 1, bookmarks: [], notes: {}, highlights: [], strokes: [], markers: [], visitedPages: [] };
}

export function saveDocState(docId: string, state: DocState): void {
  void kvSet(docKey(docId), JSON.stringify(state));
}
