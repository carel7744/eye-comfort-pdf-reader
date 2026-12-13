import { describe, expect, it } from "vitest";
import { aggregateStats, dayKey, formatDuration, type StudyStats } from "../src/stats";
import { buildMarkdown } from "../src/export";
import { progressPct, upsertRecent, type RecentDoc } from "../src/library";
import { ocrScaleFor } from "../src/ocr";
import type { DocState } from "../src/storage";

describe("aggregateStats", () => {
  const now = new Date(2026, 11, 13, 18, 0, 0); // 2026-12-13 local
  const stats: StudyStats = {
    days: {
      [dayKey(new Date(2026, 11, 13))]: { seconds: 1800, pages: 20 },
      [dayKey(new Date(2026, 11, 12))]: { seconds: 1200, pages: 10 },
      [dayKey(new Date(2026, 11, 11))]: { seconds: 600, pages: 5 },
      [dayKey(new Date(2026, 11, 9))]: { seconds: 300, pages: 2 },
    },
    sessions: [
      { start: 1, end: 2, seconds: 1800, pages: 20, doc: "a.pdf" },
      { start: 3, end: 4, seconds: 600, pages: 5, doc: "b.pdf" },
    ],
  };

  it("totals today/total/pages and session average", () => {
    const agg = aggregateStats(stats, now);
    expect(agg.todaySeconds).toBe(1800);
    expect(agg.todayPages).toBe(20);
    expect(agg.totalSeconds).toBe(3900);
    expect(agg.totalPages).toBe(37);
    expect(agg.sessionCount).toBe(2);
    expect(agg.avgSessionSeconds).toBe(1200);
  });

  it("counts a 3-day streak ending today", () => {
    expect(aggregateStats(stats, now).streakDays).toBe(3);
  });

  it("streak survives a not-yet-studied today", () => {
    const tomorrow = new Date(2026, 11, 14, 9, 0, 0);
    expect(aggregateStats(stats, tomorrow).streakDays).toBe(3);
    const later = new Date(2026, 11, 16, 9, 0, 0);
    expect(aggregateStats(stats, later).streakDays).toBe(0);
  });

  it("empty stats aggregate to zeros", () => {
    const agg = aggregateStats({ days: {}, sessions: [] }, now);
    expect(agg).toMatchObject({ totalSeconds: 0, totalPages: 0, streakDays: 0, avgSessionSeconds: 0 });
  });
});

describe("formatDuration", () => {
  it("formats h/m/s", () => {
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(125)).toBe("2m 05s");
    expect(formatDuration(3900)).toBe("1h 05m");
  });
});

describe("buildMarkdown (notes export)", () => {
  const state: DocState = {
    lastPage: 5,
    bookmarks: [5],
    notes: { "2": "my note", "4": "   " },
    highlights: [{
      id: "h1", page: 2, color: "#ffd54d", text: "important passage",
      rects: [{ x: 0, y: 0, w: 0.5, h: 0.02 }], createdAt: 1,
    }],
    strokes: [],
    markers: [{ id: "m1", page: 5, kind: "question", createdAt: 1 }],
    visitedPages: [1, 2, 5],
  };

  it("groups highlights/notes/markers/bookmarks by page", () => {
    const md = buildMarkdown("physics.pdf", state);
    expect(md).toContain("# physics — study notes");
    expect(md).toContain("## Page 2");
    expect(md).toContain("> important passage");
    expect(md).toContain("my note");
    expect(md).toContain("## Page 5");
    expect(md).toContain("Question");
    expect(md).toContain("Bookmarked");
    expect(md).not.toContain("## Page 4"); // blank note skipped
  });

  it("empty state says so", () => {
    const empty: DocState = { ...state, bookmarks: [], notes: {}, highlights: [], markers: [] };
    expect(buildMarkdown("x.pdf", empty)).toContain("No highlights");
  });
});

describe("library progress + upsert", () => {
  const doc = (over: Partial<RecentDoc>): RecentDoc => ({
    docId: "a", name: "a.pdf", numPages: 10, lastPage: 1,
    visitedPages: [], lastOpened: 1, ...over,
  });

  it("progress counts distinct visited pages", () => {
    expect(progressPct(doc({ visitedPages: [1, 2, 2, 3, 99] }))).toBe(30);
    expect(progressPct(doc({ numPages: 0, visitedPages: [1] }))).toBe(0);
  });

  it("upsert moves to front, merges visited, caps list", () => {
    let list = [doc({ docId: "a", visitedPages: [1] }), doc({ docId: "b", name: "b.pdf" })];
    list = upsertRecent(list, { docId: "b", name: "b.pdf", numPages: 10,
      lastPage: 4, visitedPages: [4], lastOpened: 2 });
    expect(list[0].docId).toBe("b");
    list = upsertRecent(list, { docId: "a", name: "a.pdf", numPages: 10,
      lastPage: 2, visitedPages: [2], lastOpened: 3 });
    expect(list[0].docId).toBe("a");
    expect(list[0].visitedPages).toEqual([1, 2]);
    for (let i = 0; i < 40; i++) {
      list = upsertRecent(list, { docId: `d${i}`, name: `d${i}.pdf`,
        numPages: 1, lastPage: 1, lastOpened: i });
    }
    expect(list.length).toBeLessThanOrEqual(30);
  });
});

describe("ocrScaleFor", () => {
  it("targets ~2200px wide, clamped", () => {
    expect(ocrScaleFor(612)).toBeCloseTo(2200 / 612, 5);
    expect(ocrScaleFor(200)).toBe(4);
    expect(ocrScaleFor(4000)).toBe(1.5);
    expect(ocrScaleFor(0)).toBe(2);
  });
});
