/** Pure geometry helpers for page-relative (0..1) rectangles. */
import type { Rect } from "./types";

const EPS = 0.0004;

const area = (r: Rect): number => r.w * r.h;

function contains(a: Rect, b: Rect): boolean {
  return b.x >= a.x - EPS && b.y >= a.y - EPS && b.x + b.w <= a.x + a.w + EPS && b.y + b.h <= a.y + a.h + EPS;
}

/** Fraction of the smaller rectangle's height that the two share vertically. */
function verticalOverlap(a: Rect, b: Rect): number {
  const top = Math.max(a.y, b.y);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  return Math.max(0, bottom - top) / Math.max(EPS, Math.min(a.h, b.h));
}

/**
 * Collapse the many client rectangles a DOM Range reports (one per text node
 * *and* per wrapping element, so every glyph run appears two or three times)
 * into one clean rectangle per line:
 *  1. drop degenerate rectangles and rectangles inside another one,
 *  2. merge rectangles that sit on the same line and touch or overlap.
 * Without this, translucent highlights are painted several times over and look
 * darker than they should, and long selections store thousands of rectangles.
 */
export function mergeRects(input: Rect[]): Rect[] {
  const rects = input.filter((r) => r.w > EPS && r.h > EPS && Number.isFinite(r.x + r.y + r.w + r.h));
  rects.sort((a, b) => area(b) - area(a));
  const kept: Rect[] = [];
  for (const r of rects) if (!kept.some((k) => contains(k, r))) kept.push(r);

  kept.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Rect[] = [];
  for (const r of kept) {
    const line = lines.find((l) => verticalOverlap(l, r) > 0.6 && r.x <= l.x + l.w + 0.006 && r.x + r.w >= l.x - 0.006);
    if (line) {
      const x1 = Math.min(line.x, r.x);
      const x2 = Math.max(line.x + line.w, r.x + r.w);
      const y1 = Math.min(line.y, r.y);
      const y2 = Math.max(line.y + line.h, r.y + r.h);
      line.x = x1; line.w = x2 - x1; line.y = y1; line.h = y2 - y1;
    } else {
      lines.push({ ...r });
    }
  }
  return lines.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Do two highlight rectangle sets cover (nearly) the same area? */
export function sameCoverage(a: Rect[], b: Rect[]): boolean {
  if (!a.length || !b.length) return false;
  const total = (rs: Rect[]): number => rs.reduce((s, r) => s + area(r), 0);
  const inter = (p: Rect, q: Rect): number => {
    const w = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x);
    const h = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
    return w > 0 && h > 0 ? w * h : 0;
  };
  let overlap = 0;
  for (const p of a) for (const q of b) overlap += inter(p, q);
  const ta = total(a);
  const tb = total(b);
  return overlap / Math.max(ta, tb) > 0.9;
}
