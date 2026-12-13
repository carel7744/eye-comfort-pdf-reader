/**
 * Study statistics (v0.3): daily + total study time, pages read and a
 * session history list, persisted through the same kv storage as settings
 * (SQLite inside Tauri, localStorage in a browser).
 *
 * "Study time" counts seconds while a document is open, the window is
 * visible and no mandatory break overlay is up. "Pages read" counts each
 * distinct document page visited once per app session.
 */
import { kvGet, kvSet } from "./storage";

export interface DayStats { seconds: number; pages: number }
export interface SessionRecord {
  start: number; // epoch ms
  end: number; // epoch ms, updated while the session runs
  seconds: number;
  pages: number;
  doc: string; // last active document name
}
export interface StudyStats {
  days: Record<string, DayStats>; // YYYY-MM-DD (local) -> totals
  sessions: SessionRecord[]; // newest last, capped
}

const STATS_KEY = "ecpr:stats";
const MAX_SESSIONS = 50;

export const dayKey = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export async function loadStats(): Promise<StudyStats> {
  try {
    const raw = await kvGet(STATS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      return { days: p.days ?? {}, sessions: Array.isArray(p.sessions) ? p.sessions : [] };
    }
  } catch { /* corrupted -> fresh */ }
  return { days: {}, sessions: [] };
}

export class StatsTracker {
  stats: StudyStats = { days: {}, sessions: [] };
  private session: SessionRecord | null = null;
  private visited = new Set<string>();
  private sinceFlush = 0;
  /** Set by the app: true while a doc is open, visible, not on a break. */
  isStudying: () => boolean = () => false;
  activeDocName: () => string = () => "";
  onChange: () => void = () => {};

  async init(): Promise<void> {
    this.stats = await loadStats();
    window.setInterval(() => this.tick(), 1000);
    window.addEventListener("beforeunload", () => this.flush());
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") this.flush();
    });
    this.onChange();
  }

  private ensureSession(): SessionRecord {
    if (!this.session) {
      this.session = { start: Date.now(), end: Date.now(), seconds: 0, pages: 0, doc: "" };
      this.stats.sessions.push(this.session);
      if (this.stats.sessions.length > MAX_SESSIONS) {
        this.stats.sessions.splice(0, this.stats.sessions.length - MAX_SESSIONS);
      }
    }
    return this.session;
  }

  private today(): DayStats {
    const k = dayKey();
    return (this.stats.days[k] ??= { seconds: 0, pages: 0 });
  }

  private tick(): void {
    if (!this.isStudying()) return;
    const s = this.ensureSession();
    s.seconds++;
    s.end = Date.now();
    s.doc = this.activeDocName() || s.doc;
    this.today().seconds++;
    if (++this.sinceFlush >= 15) this.flush();
    this.onChange();
  }

  /** Record a page view; counts once per document page per app session. */
  pageViewed(docId: string, page: number): void {
    const key = `${docId}#${page}`;
    if (this.visited.has(key)) return;
    this.visited.add(key);
    const s = this.ensureSession();
    s.pages++;
    s.end = Date.now();
    s.doc = this.activeDocName() || s.doc;
    this.today().pages++;
    this.flush();
    this.onChange();
  }

  flush(): void {
    this.sinceFlush = 0;
    void kvSet(STATS_KEY, JSON.stringify(this.stats));
  }

  get todayStats(): DayStats { return this.stats.days[dayKey()] ?? { seconds: 0, pages: 0 }; }
  get totalSeconds(): number { return aggregateStats(this.stats).totalSeconds; }
  get totalPages(): number { return aggregateStats(this.stats).totalPages; }
}

export interface StatsAggregate {
  todaySeconds: number;
  todayPages: number;
  totalSeconds: number;
  totalPages: number;
  sessionCount: number;
  /** Mean seconds per session (0 when there are no sessions). */
  avgSessionSeconds: number;
  /** Consecutive days with study time, ending today (or yesterday). */
  streakDays: number;
}

/** Pure aggregation over stored stats — unit-tested, no storage access. */
export function aggregateStats(stats: StudyStats, now = new Date()): StatsAggregate {
  const days = Object.values(stats.days);
  const totalSeconds = days.reduce((a, d) => a + d.seconds, 0);
  const totalPages = days.reduce((a, d) => a + d.pages, 0);
  const today = stats.days[dayKey(now)] ?? { seconds: 0, pages: 0 };
  let streakDays = 0;
  const cursor = new Date(now);
  // A streak survives until end of today: start from yesterday if today
  // has no study time yet.
  if (!(stats.days[dayKey(cursor)]?.seconds > 0)) cursor.setDate(cursor.getDate() - 1);
  while (stats.days[dayKey(cursor)]?.seconds > 0) {
    streakDays++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return {
    todaySeconds: today.seconds,
    todayPages: today.pages,
    totalSeconds,
    totalPages,
    sessionCount: stats.sessions.length,
    avgSessionSeconds: stats.sessions.length
      ? Math.round(stats.sessions.reduce((a, x) => a + x.seconds, 0) / stats.sessions.length)
      : 0,
    streakDays,
  };
}

export function formatDuration(totalSec: number): string {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${s}s`;
}
