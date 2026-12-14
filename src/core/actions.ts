/**
 * Command surface shared by every UI module.
 *
 * `main.ts` registers the real implementations once; widgets import this
 * object instead of importing `main.ts` (no circular imports, and every
 * action is safe to call before startup finishes).
 */

import type { DocumentRecord, MarkerKind, Rect } from "./types";
import type { PanelName, Tool } from "./store";

export interface AppActions {
  openPdf(): void;
  openPath(path: string): Promise<void>;
  openRecord(record: DocumentRecord): Promise<void>;
  closeDoc(): void;
  activateTab(id: string): Promise<void>;
  closeTab(id: string): Promise<void>;
  goToPage(page: number): void;
  goToRect(page: number, rect: Rect): void;
  zoomBy(factor: number): void;
  setZoom(mode: "width" | "page"): void;
  toggleBookmark(): void;
  toggleMarker(kind: MarkerKind): void;
  setPanel(panel: PanelName): void;
  togglePanel(): void;
  openSettings(tab?: string): void;
  closeSettings(): void;
  setTheme(id: string): void;
  cycleTheme(): void;
  toggleFocusSession(): void;
  toggleFocusMode(): void;
  startBreak(long?: boolean): void;
  setTool(tool: Tool): void;
  find(query: string): void;
  searchAll(query: string): void;
  highlightSelection(color: string): void;
  noteFromSelection(): void;
  copySelection(): void;
  summarizeSelection(): void;
  cardsFromSelection(): void;
  summarizePage(): void;
  keyConcepts(): void;
  cardsFromHighlights(): void;
  refreshMarks(): void;
  exportMarkdown(): void;
  exportPdf(): void;
  ocrPage(): void;
  toggleLang(): void;
  showShortcuts(): void;
  showPalette(): void;
  setFavorite(docId: string, favorite: boolean): void;
  removeDoc(docId: string): void;
  openHit(docId: string, page: number): void;
  newNote(page: number): void;
  editNote(id: string): void;
  deleteNote(id: string): void;
  deleteHighlight(id: string): void;
  clearInk(): void;
  undo(): void;
  redo(): void;
  /** Apply a reading profile by id. */
  setProfile(id: string): void;
  /** Save the current settings as a named custom profile. */
  saveProfile(name: string): void;
  /** Restore the comfort defaults, keeping language, profiles and the log. */
  restoreDefaults(): void;
}

const noop = (): void => {};
const noopAsync = async (): Promise<void> => {};

export const actions: AppActions = {
  openPdf: noop,
  openPath: noopAsync,
  openRecord: noopAsync,
  closeDoc: noop,
  activateTab: noopAsync,
  closeTab: noopAsync,
  goToPage: noop,
  goToRect: noop,
  zoomBy: noop,
  setZoom: noop,
  toggleBookmark: noop,
  toggleMarker: noop,
  setPanel: noop,
  togglePanel: noop,
  openSettings: noop,
  closeSettings: noop,
  setTheme: noop,
  cycleTheme: noop,
  toggleFocusSession: noop,
  toggleFocusMode: noop,
  startBreak: noop,
  setTool: noop,
  find: noop,
  searchAll: noop,
  highlightSelection: noop,
  noteFromSelection: noop,
  copySelection: noop,
  summarizeSelection: noop,
  cardsFromSelection: noop,
  summarizePage: noop,
  keyConcepts: noop,
  cardsFromHighlights: noop,
  refreshMarks: noop,
  exportMarkdown: noop,
  exportPdf: noop,
  ocrPage: noop,
  toggleLang: noop,
  showShortcuts: noop,
  showPalette: noop,
  setFavorite: noop,
  removeDoc: noop,
  openHit: noop,
  newNote: noop,
  editNote: noop,
  deleteNote: noop,
  deleteHighlight: noop,
  clearInk: noop,
  undo: noop,
  redo: noop,
  setProfile: noop,
  saveProfile: noop,
  restoreDefaults: noop,
};

export function setActions(impl: Partial<AppActions>): void {
  Object.assign(actions, impl);
}
