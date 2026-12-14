import { describe, expect, it } from "vitest";
import { planCanvas } from "../src/core/geometry";

describe("planCanvas (1 canvas pixel = 1 screen pixel)", () => {
  it("is native resolution on a 100 % display (no resampling)", () => {
    const p = planCanvas(816, 1056, 1);
    expect([p.pixelW, p.pixelH, p.cssW, p.cssH]).toEqual([816, 1056, 816, 1056]);
    expect(p.exact).toBe(true);
  });

  it.each([1.25, 1.5, 1.75, 2, 2.5, 3])("maps exactly onto device pixels at %s", (ratio) => {
    const p = planCanvas(817, 1055, ratio);
    expect(p.exact).toBe(true);
    // css size * ratio is the pixel size, to floating point precision
    expect(p.cssW * ratio).toBeCloseTo(p.pixelW, 9);
    expect(p.cssH * ratio).toBeCloseTo(p.pixelH, 9);
    expect(Math.abs(p.cssW - 817)).toBeLessThan(0.5);
    expect(Math.abs(p.cssH - 1055)).toBeLessThan(0.5);
  });

  it("caps at 3x and never goes below 1x", () => {
    expect(planCanvas(100, 100, 5).pixelW).toBe(300);
    expect(planCanvas(100, 100, 0.5).pixelW).toBe(100);
    expect(planCanvas(100, 100, Number.NaN).pixelW).toBe(100);
  });

  it("falls back to the layout size when the pixel budget forces a lower ratio", () => {
    const p = planCanvas(3000, 4000, 3, 20_000_000);
    expect(p.exact).toBe(false);
    expect(p.pixelW * p.pixelH).toBeLessThanOrEqual(20_000_000 * 1.01);
    expect(p.pixelW).toBeGreaterThan(3000);
    expect(p.cssW).toBe(3000);
    expect(p.cssH).toBe(4000);
    expect(p.sx).toBeCloseTo(p.pixelW / 3000, 9);
  });
});