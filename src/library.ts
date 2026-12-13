/**
 * Library / history (v0.4): recent documents with reading progress,
 * persisted through the kv storage (SQLite in Tauri, localStorage in a
 * browser). This registry is also what makes notes search across ALL
 * known documents possible — kv storage has no key listing, so the app
 * remembers which docIds exist here.
 *
 * Note: reopening a recent document still needs the user to pick the file
 * (browsers/Tauri do not hand back arbitrary paths); the panel shows
 * progress and annotation counts, and clicking an already-open document
 * switches to its tab.
 */
import { kvGet, kvSet } from "./storage";

export interface RecentDoc {
  docId: string;
  name: string;
  numPages: number;
  lastPage: number;
  /** Distinct pages visited, for an honest progress percentage. */
  visitedPages: number[];
  lastOpened: number; // epoch ms
}

const LIBRARY_KEY = "ecpr:library";
const MAX_RECENT = 30;

export function progressPct(doc: Pick<RecentDoc, "numPages" | "visitedPages">): number {
  if (doc.numPages <= 0) return 0;
  const visited = new Set(doc.visitedPages.filter((p) => p >= 1 && p <= doc.numPages));
  return Math.round((visited.size / doc.numPages) * 100);
}

/** Pure upsert: newest first, capped, visited pages merged. */
export function upsertRecent(
  list: RecentDoc[],
  entry: Omit<RecentDoc, "visitedPages"> & { visitedPages?: number[] },
): RecentDoc[] {
  const existing = list.find((d) => d.docId === entry.docId);
  const merged: RecentDoc = {
    ...entry,
    visitedPages: [...new Set([...(existing?.visitedPages ?? []), ...(entry.visitedPages ?? [])])]
      .sort((a, b) => a - b),
  };
  return [merged, ...list.filter((d) => d.docId !== entry.docId)].slice(0, MAX_RECENT);
}

export async function loadLibrary(): Promise<RecentDoc[]> {
  try {
    const raw = await kvGet(LIBRARY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((d) => d && typeof d.docId === "string");
      }
    }
  } catch { /* corrupted -> empty library */ }
  return [];
}

export function saveLibrary(list: RecentDoc[]): void {
  void kvSet(LIBRARY_KEY, JSON.stringify(list));
}
