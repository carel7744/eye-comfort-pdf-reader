/** Types mirroring the Rust core (serde camelCase). */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

export interface DocumentRecord {
  id: string;
  path: string;
  title: string;
  numPages: number;
  sizeBytes: number;
  addedAt: number;
  lastOpenedAt: number;
  lastPage: number;
  readSeconds: number;
  favorite: boolean;
}

export interface Highlight {
  id: string;
  docId: string;
  page: number;
  color: string;
  text: string;
  rects: Rect[];
  note?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Stroke {
  id: string;
  docId: string;
  page: number;
  tool: string;
  color: string;
  width: number;
  opacity: number;
  points: Point[];
  createdAt: number;
}

export interface Note {
  id: string;
  docId: string;
  page: number;
  body: string;
  quote?: string | null;
  color?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type MarkerKind = "important" | "question" | "review";

export interface Marker {
  id: string;
  docId: string;
  page: number;
  kind: MarkerKind;
  createdAt: number;
}

export interface Bookmark {
  id: string;
  docId: string;
  page: number;
  label: string;
  createdAt: number;
}

export interface DocMarks {
  highlights: Highlight[];
  strokes: Stroke[];
  notes: Note[];
  markers: Marker[];
  bookmarks: Bookmark[];
}

export interface Flashcard {
  id: string;
  docId?: string | null;
  page?: number | null;
  front: string;
  back: string;
  source: string;
  known: number;
  unknown: number;
  lastReviewed?: number | null;
  createdAt: number;
}

export interface Session {
  id: string;
  docId: string;
  docTitle: string;
  startedAt: number;
  endedAt: number;
  seconds: number;
  pages: number;
  day: string;
}

export interface DayStat { day: string; seconds: number; pages: number }

export interface StatsSummary {
  todaySeconds: number;
  todayPages: number;
  totalSeconds: number;
  totalPages: number;
  streakDays: number;
  avgSessionSeconds: number;
  sessionsCount: number;
  days: DayStat[];
  recentSessions: Session[];
}

export interface DocHit { kind: string; page: number; snippet: string; color?: string | null }
export interface StudyHit { kind: string; docId: string; docTitle: string; page: number; snippet: string }

export interface Settings {
  theme: string;
  brightness: number;
  warmth: number;
  contrast: number;
  grayscale: boolean;
  /** 0 = paper colours, 100 = inverted night page. Screen only. */
  pageInvert: number;
  readingWidth: number;
  customBg: string;
  customText: string;
  customAccent: string;
  customContrast: number;
  pageGap: number;
  lang: string;
  viewMode: string;
  breaksEnabled: boolean;
  breakIntervalMin: number;
  breakDurationSec: number;
  breakSkippable: boolean;
  longBreakMin: number;
  longBreakEvery: number;
  /** Nudge for a slow, complete blink between breaks. */
  blinkNudge: boolean;
  blinkNudgeMin: number;
  /** Continuous work without a break that forces a long break. */
  stretchLimitMin: number;
  focusMinutes: number;
  ambient: string;
  ambientVolume: number;
  pageTransitions: boolean;
  reduceMotion: boolean;
  highlightColors: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "warm-dark",
  brightness: 88,
  warmth: 14,
  contrast: 100,
  grayscale: false,
  pageInvert: 0,
  readingWidth: 100,
  customBg: "#14161a",
  customText: "#e8e2d6",
  customAccent: "#8ab4a0",
  customContrast: 100,
  pageGap: 24,
  lang: "en",
  viewMode: "scroll",
  breaksEnabled: true,
  breakIntervalMin: 20,
  breakDurationSec: 20,
  breakSkippable: false,
  longBreakMin: 5,
  // 20-minute breaks with a longer one every third: a 5-minute pause each hour.
  longBreakEvery: 3,
  blinkNudge: true,
  blinkNudgeMin: 5,
  stretchLimitMin: 45,
  focusMinutes: 25,
  ambient: "off",
  ambientVolume: 0.25,
  pageTransitions: true,
  reduceMotion: false,
  highlightColors: ["#f4d06f", "#9ad29b", "#8cc7e8", "#e79fb4", "#c3a6ea"],
};
