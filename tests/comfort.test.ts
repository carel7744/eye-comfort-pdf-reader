import { describe, expect, it } from "vitest";
import { ComfortEngine, adherence, emptyLog, mergeLog } from "../src/core/comfort";
import type { ComfortInput, ComfortPolicy } from "../src/core/comfort";
import { GAP_SEC } from "../src/core/timing";

const policy: ComfortPolicy = { idleSec: 60, awaySec: 300 };
const DAY = "2026-01-09";

function make(): ComfortEngine {
  return new ComfortEngine(() => DAY, () => policy, 0);
}

const reading = (at: number): ComfortInput => ({ visible: true, focused: true, breaking: false, lastInputAt: at });

/** Tick once per second, from `from` for `seconds`. */
function run(engine: ComfortEngine, from: number, seconds: number, input: (at: number) => ComfortInput = reading) {
  let t = from;
  for (let i = 0; i < seconds; i += 1) {
    t += 1000;
    engine.tick(t, input(t));
  }
  return t;
}

describe("ComfortEngine", () => {
  it("counts reading time only while the reader is actually there", () => {
    const engine = make();
    engine.tick(0, reading(0));
    const t = run(engine, 0, 120);
    const snap = engine.snapshot();
    expect(snap.activeSec).toBeCloseTo(120, 5);
    expect(snap.idleSec).toBe(0);
    expect(snap.continuousSec).toBeCloseTo(120, 5);
    expect(snap.activity).toBe("active");
    expect(t).toBe(120_000);
  });

  it("turns input silence into idle time, then into an interruption", () => {
    const engine = make();
    engine.tick(0, reading(0));
    run(engine, 0, 400, () => ({ visible: true, focused: true, breaking: false, lastInputAt: 0 })); // no input at all
    const snap = engine.snapshot();
    // Active while the input was still recent, idle from 60 s of silence,
    // then an interruption once the silence passed 5 minutes.
    expect(snap.activeSec).toBeGreaterThan(50);
    expect(snap.activeSec).toBeLessThan(65);
    expect(snap.idleSec).toBeGreaterThan(200);
    expect(snap.interruptions).toBe(1);
    expect(snap.continuousSec).toBe(0);
  });

  it("counts one interruption per absence, not one per tick", () => {
    const engine = make();
    engine.tick(0, reading(0));
    run(engine, 0, 600, () => ({ visible: true, focused: true, breaking: false, lastInputAt: 0 }));
    expect(engine.snapshot().interruptions).toBe(1);
  });

  it("an unfocused or hidden window is never reading time", () => {
    const engine = make();
    engine.tick(0, reading(0));
    const t = run(engine, 0, 60, (at) => ({ visible: false, focused: false, breaking: false, lastInputAt: at }));
    expect(engine.snapshot().activeSec).toBe(0);
    expect(engine.snapshot().awaySec).toBeCloseTo(60, 5);
    expect(t).toBe(60_000);
  });

  it("a sleep-sized gap is rest, not reading", () => {
    const engine = make();
    engine.tick(0, reading(0));
    run(engine, 0, 100);
    const before = engine.snapshot().activeSec;
    engine.tick(100_000 + (GAP_SEC + 60) * 1000, reading(100_000 + (GAP_SEC + 60) * 1000));
    const after = engine.snapshot();
    expect(after.activeSec).toBeCloseTo(before, 5);
    expect(after.continuousSec).toBe(0);
    expect(after.awaySec).toBeGreaterThan(GAP_SEC);
  });

  it("a break screen is not reading time and a skipped break does not rest the eyes", () => {
    const engine = make();
    engine.tick(0, reading(0));
    let t = run(engine, 0, 100);
    engine.breakStarted();
    t = run(engine, t, 20, (at) => ({ ...reading(at), breaking: true }));
    expect(engine.snapshot().activeSec).toBeCloseTo(100, 5);
    engine.breakEnded(false); // skipped
    expect(engine.snapshot().continuousSec).toBeCloseTo(100, 5);
    expect(engine.snapshot().skipped).toBe(1);
    expect(engine.snapshot().breaks).toBe(0);
    engine.breakEnded(true); // completed
    expect(engine.snapshot().continuousSec).toBe(0);
    expect(engine.snapshot().breaks).toBe(1);
  });

  it("keeps the longest stretch of the day", () => {
    const engine = make();
    engine.tick(0, reading(0));
    let t = run(engine, 0, 200);
    engine.breakEnded(true);
    t = run(engine, t, 50);
    expect(engine.snapshot().longestStretchSec).toBeCloseTo(200, 5);
    expect(engine.snapshot().continuousSec).toBeCloseTo(50, 5);
  });

  it("hands back the finished day when the date rolls over", () => {
    let day = DAY;
    const engine = new ComfortEngine(() => day, () => policy, 0);
    engine.tick(0, reading(0));
    run(engine, 0, 60);
    day = "2026-01-10";
    const result = engine.tick(61_000, reading(61_000));
    expect(result.rolledFrom?.day).toBe(DAY);
    expect(result.rolledFrom?.activeSec).toBeCloseTo(60, 5);
    expect(result.snapshot.activeSec).toBe(0);
    expect(result.snapshot.day).toBe("2026-01-10");
  });

  it("adopts a saved log for the same day only", () => {
    const engine = make();
    engine.adopt({ ...emptyLog(DAY), activeSec: 600, breaks: 3 });
    expect(engine.snapshot().activeSec).toBe(600);
    expect(engine.snapshot().breaks).toBe(3);
    engine.adopt({ ...emptyLog("2025-01-01"), activeSec: 9999 });
    expect(engine.snapshot().activeSec).toBe(600);
  });
});

describe("comfort log helpers", () => {
  it("merges two logs of the same day without losing or double counting", () => {
    const a = { ...emptyLog(DAY), activeSec: 100, breaks: 1, longestStretchSec: 1200 };
    const b = { ...emptyLog(DAY), activeSec: 50, skipped: 2, interruptions: 1, longestStretchSec: 900 };
    expect(mergeLog(a, b)).toEqual({
      day: DAY, activeSec: 150, idleSec: 0, awaySec: 0, breaks: 1, skipped: 2, interruptions: 1, longestStretchSec: 1200,
    });
  });

  it("never merges across days", () => {
    const a = { ...emptyLog(DAY), activeSec: 100 };
    const b = { ...emptyLog("2026-01-10"), activeSec: 50 };
    expect(mergeLog(a, b)).toEqual(b);
  });

  it("reports break adherence as a percentage", () => {
    expect(adherence({ breaks: 0, skipped: 0 })).toBe(0);
    expect(adherence({ breaks: 3, skipped: 1 })).toBe(75);
    expect(adherence({ breaks: 4, skipped: 0 })).toBe(100);
  });
});