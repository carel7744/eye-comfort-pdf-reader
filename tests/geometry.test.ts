import { describe, expect, it } from "vitest";
import { mergeRects, sameCoverage } from "../src/core/geometry";

const R = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

describe("mergeRects", () => {
  it("drops rectangles contained in another (Range reports node + element boxes)", () => {
    const out = mergeRects([R(0.1, 0.1, 0.5, 0.02), R(0.1, 0.1, 0.5, 0.02), R(0.2, 0.1, 0.1, 0.02)]);
    expect(out).toHaveLength(1);
  });
  it("merges touching boxes on the same line, keeps separate lines apart", () => {
    const out = mergeRects([R(0.1, 0.1, 0.2, 0.02), R(0.3, 0.101, 0.2, 0.02), R(0.1, 0.2, 0.3, 0.02)]);
    expect(out).toHaveLength(2);
    expect(out[0].w).toBeCloseTo(0.4, 3);
  });
  it("does not merge distant boxes on one line (column gap)", () => {
    expect(mergeRects([R(0.05, 0.1, 0.2, 0.02), R(0.6, 0.1, 0.2, 0.02)])).toHaveLength(2);
  });
  it("ignores degenerate / non-finite rectangles", () => {
    expect(mergeRects([R(0, 0, 0, 0), R(NaN, 0, 1, 1), R(0.1, 0.1, 0.1, 0.1)])).toHaveLength(1);
  });
  it("handles thousands of duplicates quickly", () => {
    const many = Array.from({ length: 3000 }, (_, i) => R(0.1 + (i % 3) * 0.01, 0.1 + Math.floor(i / 300) * 0.03, 0.3, 0.02));
    const t0 = performance.now();
    const out = mergeRects(many);
    expect(out.length).toBeLessThanOrEqual(10);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe("sameCoverage", () => {
  it("detects the same passage", () => {
    expect(sameCoverage([R(0.1, 0.1, 0.3, 0.02)], [R(0.1, 0.1005, 0.3, 0.02)])).toBe(true);
  });
  it("rejects different passages and empty sets", () => {
    expect(sameCoverage([R(0.1, 0.1, 0.3, 0.02)], [R(0.1, 0.5, 0.3, 0.02)])).toBe(false);
    expect(sameCoverage([], [R(0, 0, 1, 1)])).toBe(false);
  });
});
