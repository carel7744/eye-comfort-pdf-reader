import { describe, expect, it } from "vitest";
import { BreakScheduler, FocusClock, GAP_SEC } from "../src/core/timing";
import type { BreakPolicy } from "../src/core/timing";

const base: BreakPolicy = { enabled: true, intervalSec: 60, breakSec: 20, longBreakSec: 120, longEvery: 3, skippable: false };

/** Drive a scheduler second by second. */
function run(s: BreakScheduler, from: number, seconds: number, active = true) {
  const events: { at: number; what: string }[] = [];
  let t = from;
  for (let i = 0; i < seconds; i += 1) {
    t += 1000;
    const r = s.tick(t, active);
    if (r.started) events.push({ at: t, what: r.started.long ? "long" : "short" });
    if (r.finished) events.push({ at: t, what: r.finished.skipped ? "skipped" : "done" });
  }
  return { t, events };
}

describe("BreakScheduler", () => {
  it("starts a break after the configured working time, and ends it after the break length", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    const { events } = run(s, 0, 100);
    expect(events[0]).toEqual({ at: 60_000, what: "short" });
    expect(events[1]).toEqual({ at: 80_000, what: "done" });
  });

  it("does not count hidden / document-less time as work", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    let r = run(s, 0, 50, true);
    r = run(s, r.t, 10, false); // 10 s hidden: not work, shorter than a break → not a rest either
    expect(r.events).toEqual([]);
    r = run(s, r.t, 9, true);
    expect(r.events).toEqual([]); // 59 s of work so far
    r = run(s, r.t, 2, true);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
  });

  it("an absence at least as long as a break counts as rest", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    let r = run(s, 0, 55, true);
    r = run(s, r.t, 25, false); // away 25 s ≥ breakSec 20
    r = run(s, r.t, 30, true);
    expect(r.events).toEqual([]); // work clock restarted: only 30 s worked
    expect(s.snapshot(r.t).workedSec).toBe(30);
  });

  it("changing settings does not restart the work clock", () => {
    let policy = base;
    const s = new BreakScheduler(() => policy);
    s.tick(0, true);
    let r = run(s, 0, 40, true);
    policy = { ...policy, breakSec: 25, longEvery: 4 }; // user fiddles with unrelated sliders
    r = run(s, r.t, 15, true);
    expect(r.events).toEqual([]);
    r = run(s, r.t, 6, true);
    expect(r.events[0].what).toBe("short"); // still at the original 60 s mark
    expect(r.events[0].at).toBe(60_000);
  });

  it("a shorter interval applies immediately to time already worked", () => {
    let policy = base;
    const s = new BreakScheduler(() => policy);
    s.tick(0, true);
    let r = run(s, 0, 30, true);
    policy = { ...policy, intervalSec: 30 };
    r = run(s, r.t, 2, true);
    expect(r.events[0].what).toBe("short");
  });

  it("treats a sleep/hibernate gap as away, never as work", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    s.tick(10_000, true);
    const r = s.tick(10_000 + (GAP_SEC + 5) * 1000 + 3_600_000, true); // laptop slept for an hour
    expect(r.started).toBeUndefined();
    expect(s.snapshot(10_000 + 3_600_000 + 35_000).workedSec).toBeLessThan(15);
  });

  it("a throttled timer (one late tick) cannot skip or double-count the break", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    s.tick(20_000, true);
    const r = s.tick(61_000, true);
    expect(r.started).toBeUndefined(); // 41 s gap > GAP_SEC is away time
    expect(s.snapshot(61_000).phase).toBe("working");
  });

  it("break countdown is deadline-based: remaining time is exact whatever the tick rate", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    run(s, 0, 60);
    expect(s.snapshot(60_000).breakLeftSec).toBe(20);
    expect(s.snapshot(75_500).breakLeftSec).toBe(5);
    const r = s.tick(95_000, false); // coming back after a long freeze: break is over
    expect(r.finished).toEqual({ skipped: false });
  });

  it("with longEvery=3 the 3rd and 6th breaks are long (hourly at 20-minute intervals)", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    const { events } = run(s, 0, 900);
    const kinds = events.filter((e) => e.what === "short" || e.what === "long").map((e) => e.what);
    expect(kinds.slice(0, 6)).toEqual(["short", "short", "long", "short", "short", "long"]);
  });

  it("every n-th break is long", () => {
    const s = new BreakScheduler(() => ({ ...base, longEvery: 2 }));
    s.tick(0, true);
    const { events } = run(s, 0, 500);
    const kinds = events.filter((e) => e.what === "short" || e.what === "long").map((e) => e.what);
    expect(kinds.slice(0, 4)).toEqual(["short", "long", "short", "long"]);
  });

  it("mandatory breaks cannot be skipped; skippable ones can, without counting as completed", () => {
    let policy = base;
    const s = new BreakScheduler(() => policy);
    s.tick(0, true);
    run(s, 0, 61);
    expect(s.skip()).toBe(false);
    policy = { ...policy, skippable: true };
    expect(s.skip()).toBe(true);
    expect(s.snapshot(62_000).phase).toBe("working");
    expect(s.snapshot(62_000).completed).toBe(0);
    expect(s.snapshot(62_000).workedSec).toBe(0);
  });

  it("disabled breaks never start and keep the clock at zero", () => {
    const s = new BreakScheduler(() => ({ ...base, enabled: false }));
    s.tick(0, true);
    expect(run(s, 0, 600).events).toEqual([]);
    expect(s.snapshot(600_000).phase).toBe("off");
  });

  it("manual break starts immediately, and not twice", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    expect(s.startNow(1000, false)).toEqual({ long: false, seconds: 20 });
    expect(s.startNow(2000)).toBeNull();
  });

  it("enforces sane minimums (no 0-second break, no 0-second interval)", () => {
    const s = new BreakScheduler(() => ({ ...base, intervalSec: 0, breakSec: 0 }));
    s.tick(0, true);
    const { events } = run(s, 0, 30);
    expect(events[0]).toEqual({ at: 10_000, what: "short" });
    expect(events[1].at - events[0].at).toBe(5_000);
  });

  it("a long stretch without a completed break escalates the next break", () => {
    // Skips are allowed here on purpose: they are what makes a stretch long.
    const policy: BreakPolicy = { ...base, longEvery: 0, skippable: true, stretchLimitSec: 120 };
    const s = new BreakScheduler(() => policy);
    s.tick(0, true);
    let r = run(s, 0, 61);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
    expect(s.skip()).toBe(true); // a skipped break is not a rest
    expect(s.snapshot(r.t).stretchSec).toBe(60);
    r = run(s, r.t, 61);
    expect(r.events.map((e) => e.what)).toEqual(["long"]); // 120 s of stretch reached
  });

  it("a completed break resets the stretch", () => {
    const policy: BreakPolicy = { ...base, longEvery: 0, skippable: true, stretchLimitSec: 120 };
    const s = new BreakScheduler(() => policy);
    s.tick(0, true);
    let r = run(s, 0, 61);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
    r = run(s, r.t, 19); // the 20-second break runs to its deadline, exactly
    expect(r.events.map((e) => e.what)).toEqual(["done"]);
    expect(s.snapshot(r.t).stretchSec).toBe(0);
    r = run(s, r.t, 61);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
  });

  it("without a stretch limit the escalation never happens", () => {
    const s = new BreakScheduler(() => ({ ...base, longEvery: 0, skippable: true }));
    s.tick(0, true);
    let r = run(s, 0, 61);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
    s.skip();
    r = run(s, r.t, 61);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
    expect(s.snapshot(r.t).stretchSec).toBe(120);
  });

  it("pause freezes the work clock and resume does not credit the paused gap", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    let r = run(s, 0, 30);
    expect(s.snapshot(r.t).workedSec).toBe(30);
    s.pause();
    r = run(s, r.t, 300); // five minutes paused
    expect(r.events).toEqual([]);
    expect(s.snapshot(r.t).paused).toBe(true);
    expect(s.snapshot(r.t).workedSec).toBe(30);
    s.resume(r.t);
    r = run(s, r.t, 31);
    expect(r.events.map((e) => e.what)).toEqual(["short"]);
  });

  it("a deferred break is postponed, never cancelled or shortened", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    let r = run(s, 0, 50);
    s.defer(40); // the reader is in the middle of an annotation
    expect(s.snapshot(r.t).workedSec).toBe(10);
    r = run(s, r.t, 51);
    expect(r.events[0]?.what).toBe("short");
    expect(r.events[0].at - 50_000).toBe(50_000); // 60 s of work, counted from the defer
  });

  it("deferring cannot move the clock backwards, and does nothing during a break", () => {
    const s = new BreakScheduler(() => base);
    s.tick(0, true);
    const r = run(s, 0, 10);
    s.defer(9999);
    expect(s.snapshot(r.t).workedSec).toBe(0);
    s.startNow(r.t, false);
    const left = s.snapshot(r.t).breakLeftSec;
    s.defer(30);
    expect(s.snapshot(r.t).breakLeftSec).toBe(left);
    expect(s.snapshot(r.t).phase).toBe("break");
  });
});

describe("FocusClock", () => {
  it("counts down from the deadline, not from tick counts", () => {
    const f = new FocusClock(25 * 60);
    f.start(1_000);
    expect(f.remaining(1_000)).toBe(1500);
    expect(f.remaining(1_000 + 600_000)).toBe(900);
    expect(f.completeIfDue(1_000 + 1_499_000)).toBe(false);
    expect(f.completeIfDue(1_000 + 1_500_000)).toBe(true);
    expect(f.completeIfDue(1_000 + 1_600_000)).toBe(false); // exactly once
    expect(f.remaining(2_000_000)).toBe(0);
  });
  it("pause keeps the remaining time, resume continues", () => {
    const f = new FocusClock(100);
    f.start(0);
    f.pause(30_000);
    expect(f.remaining(999_999)).toBe(70);
    f.start(1_000_000);
    expect(f.remaining(1_010_000)).toBe(60);
  });
  it("reset and setTotal behave", () => {
    const f = new FocusClock(60);
    f.start(0);
    f.setTotal(120); // ignored while running
    expect(f.total).toBe(60);
    f.reset();
    f.setTotal(120);
    expect(f.remaining(0)).toBe(120);
  });
});
