import { describe, expect, it } from "vitest";
import { BlinkPacer, breakScript, phaseAt, phaseLeft } from "../src/core/eyecare";

const total = (script: { seconds: number }[]): number => script.reduce((sum, phase) => sum + phase.seconds, 0);

describe("breakScript", () => {
  it("uses the whole break, without losing or inventing seconds", () => {
    for (const [seconds, long] of [[20, false], [25, false], [30, false], [120, true], [300, true], [7, false]] as const) {
      expect(total(breakScript(seconds, long))).toBe(seconds);
    }
  });

  it("gives a 20-second break the 20-20-20 shape: far, blink, near-far", () => {
    const script = breakScript(20, false);
    expect(script.map((phase) => phase.kind)).toEqual(["far", "blink", "nearFar"]);
    expect(script.map((phase) => phase.seconds)).toEqual([8, 5, 7]);
    expect(script[0].startSec).toBe(0);
    expect(script[1].startSec).toBe(8);
    expect(script[2].startSec).toBe(13);
  });

  it("adds movement to a long break", () => {
    const script = breakScript(300, true);
    expect(script.map((phase) => phase.kind)).toEqual(["far", "blink", "nearFar", "move"]);
    const move = script[script.length - 1];
    expect(move.seconds).toBeGreaterThanOrEqual(60);
  });

  it("drops phases that would round to zero instead of stretching them", () => {
    const script = breakScript(3, true);
    expect(total(script)).toBe(3);
    expect(script.every((phase) => phase.seconds >= 1)).toBe(true);
  });

  it("never returns an empty script", () => {
    expect(breakScript(0, false)).toEqual([{ kind: "far", startSec: 0, seconds: 1 }]);
  });
});

describe("phaseAt / phaseLeft", () => {
  const script = breakScript(20, false);

  it("walks through the phases in order", () => {
    expect(phaseAt(script, 0)?.kind).toBe("far");
    expect(phaseAt(script, 7.9)?.kind).toBe("far");
    expect(phaseAt(script, 8)?.kind).toBe("blink");
    expect(phaseAt(script, 13)?.kind).toBe("nearFar");
    expect(phaseAt(script, 19)?.kind).toBe("nearFar");
  });

  it("clamps to the last phase after the end", () => {
    expect(phaseAt(script, 999)?.kind).toBe("nearFar");
    expect(phaseAt([], 5)).toBeNull();
  });

  it("counts the seconds left in a phase", () => {
    const first = script[0];
    expect(phaseLeft(first, 0)).toBe(8);
    expect(phaseLeft(first, 3)).toBe(5);
    expect(phaseLeft(first, 8)).toBe(0);
    expect(phaseLeft(first, 99)).toBe(0);
  });
});

describe("BlinkPacer", () => {
  it("stays quiet for the first interval, then fires once per interval", () => {
    const pacer = new BlinkPacer(300);
    expect(pacer.due(0, true)).toBe(false); // arms itself
    expect(pacer.due(299_000, true)).toBe(false);
    expect(pacer.due(300_000, true)).toBe(true);
    expect(pacer.due(300_100, true)).toBe(false);
    expect(pacer.due(600_000, true)).toBe(true);
  });

  it("does not fire while the reader is away", () => {
    const pacer = new BlinkPacer(60);
    pacer.due(0, true);
    expect(pacer.due(120_000, false)).toBe(false);
    expect(pacer.due(120_100, true)).toBe(true); // one catch-up nudge, no burst
    expect(pacer.due(120_200, true)).toBe(false);
  });

  it("is off when the interval is zero", () => {
    const pacer = new BlinkPacer(0);
    expect(pacer.due(0, true)).toBe(false);
    expect(pacer.due(10_000_000, true)).toBe(false);
  });

  it("defers the next nudge after a break", () => {
    const pacer = new BlinkPacer(60);
    pacer.due(0, true);
    pacer.defer(30_000);
    expect(pacer.due(60_000, true)).toBe(false);
    expect(pacer.due(90_000, true)).toBe(true);
  });

  it("reports the seconds until the next nudge", () => {
    const pacer = new BlinkPacer(60);
    expect(pacer.untilDue(0)).toBe(0); // idle until the first tick
    pacer.due(1_000, true);
    expect(pacer.untilDue(31_000)).toBe(30);
    pacer.reset();
    expect(pacer.untilDue(31_000)).toBe(0);
  });
});