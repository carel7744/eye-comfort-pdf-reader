/**
 * Eye Comfort Engine: measurement of reading time, not scheduling.
 *
 * `BreakScheduler` (core/timing.ts) decides *when* a break is due; this module
 * records what actually happened, so the dashboard and the stretch guard have
 * honest numbers. The two never duplicate each other's timers.
 *
 * Rules
 *  - Only time with a document open, the window visible, the app focused, no
 *    break screen up *and* recent real input counts as active reading. Input
 *    silence of `idleSec` turns it into idle time; `awaySec` turns it into an
 *    interruption.
 *  - A gap between ticks longer than `GAP_SEC` (sleep, hibernate, a frozen tab)
 *    is never credited as reading, whatever the input timestamps say.
 *  - A break screen is neither reading time nor a rest until it is completed:
 *    a skipped break keeps the continuous stretch running.
 *  - Counters belong to a civil day. When the day changes, `tick` hands back
 *    the finished day so the caller can persist it before the counters reset.
 *
 * Pure: the caller passes the clock and the input state in.
 */

import { GAP_SEC } from "./timing";

export type Activity = "active" | "idle" | "away";

export interface ComfortInput {
  /** Window visible and the application focused. */
  visible: boolean;
  focused: boolean;
  /** A break screen is up. */
  breaking: boolean;
  /** Timestamp (ms) of the last real input: pointer, key, wheel, scroll. */
  lastInputAt: number;
}

export interface ComfortPolicy {
  /** Input silence that ends active reading. */
  idleSec: number;
  /** Silence that counts as an interruption (the reader left). */
  awaySec: number;
}

export const DEFAULT_COMFORT_POLICY: ComfortPolicy = { idleSec: 60, awaySec: 300 };

/** One day of counters, exactly what gets persisted. */
export interface ComfortLog {
  day: string;
  activeSec: number;
  idleSec: number;
  awaySec: number;
  breaks: number;
  skipped: number;
  interruptions: number;
  longestStretchSec: number;
}

export interface ComfortSnapshot extends ComfortLog {
  /** Active reading since the last completed break. */
  continuousSec: number;
  /** Active reading plus break time since the last break ended. */
  sinceBreakSec: number;
  /** This run of the application. */
  sessionSec: number;
  /** Current classification of the reader. */
  activity: Activity;
}

export function emptyLog(day: string): ComfortLog {
  return { day, activeSec: 0, idleSec: 0, awaySec: 0, breaks: 0, skipped: 0, interruptions: 0, longestStretchSec: 0 };
}

/**
 * Combine two logs for the same day. Used when the engine is adopted from disk
 * and when a day is flushed twice (restart, crash, sleep), so no time is lost
 * and no time is counted twice.
 */
export function mergeLog(a: ComfortLog, b: ComfortLog): ComfortLog {
  if (a.day !== b.day) return b;
  return {
    day: a.day,
    activeSec: a.activeSec + b.activeSec,
    idleSec: a.idleSec + b.idleSec,
    awaySec: a.awaySec + b.awaySec,
    breaks: a.breaks + b.breaks,
    skipped: a.skipped + b.skipped,
    interruptions: a.interruptions + b.interruptions,
    longestStretchSec: Math.max(a.longestStretchSec, b.longestStretchSec),
  };
}

/** Break adherence in percent (completed / all breaks), 0 when none happened. */
export function adherence(log: Pick<ComfortLog, "breaks" | "skipped">): number {
  const total = log.breaks + log.skipped;
  return total ? Math.round((log.breaks / total) * 100) : 0;
}

export class ComfortEngine {
  private log: ComfortLog;
  private continuous = 0;
  private sinceBreak = 0;
  private session = 0;
  private last: number | null = null;
  private silentRun = 0;
  private countedInterruption = false;
  private activity: Activity = "away";

  constructor(
    private readonly dayOf: (now: number) => string,
    private readonly policy: () => ComfortPolicy = () => DEFAULT_COMFORT_POLICY,
    now = Date.now(),
  ) {
    this.log = emptyLog(dayOf(now));
  }

  /** Load the persisted log for today (a log for another day is ignored). */
  adopt(log: ComfortLog | null | undefined, now = Date.now()): void {
    if (!log || log.day !== this.dayOf(now)) return;
    this.log = { ...emptyLog(log.day), ...log };
    this.log.longestStretchSec = Math.max(this.log.longestStretchSec, this.continuous);
  }

  /** Current day log, ready to persist. */
  dayLog(): ComfortLog {
    return { ...this.log, longestStretchSec: Math.max(this.log.longestStretchSec, this.continuous) };
  }

  snapshot(): ComfortSnapshot {
    return {
      ...this.dayLog(),
      continuousSec: this.continuous,
      sinceBreakSec: this.sinceBreak,
      sessionSec: this.session,
      activity: this.activity,
    };
  }

  /** The reader started a break screen. */
  breakStarted(): void {
    this.sinceBreak = 0;
  }

  /** The break screen closed: completed counts as rest, skipped does not. */
  breakEnded(completed: boolean): void {
    if (completed) {
      this.log.breaks += 1;
      this.continuous = 0;
    } else {
      this.log.skipped += 1;
    }
  }

  /**
   * Advance to `now`. Returns the finished log when the civil day rolled over,
   * so the caller can persist it before the counters restart.
   */
  tick(now: number, input: ComfortInput): { snapshot: ComfortSnapshot; rolledFrom: ComfortLog | null } {
    const day = this.dayOf(now);
    let rolledFrom: ComfortLog | null = null;
    if (day !== this.log.day) {
      rolledFrom = this.dayLog();
      this.log = emptyLog(day);
      this.continuous = 0;
      this.sinceBreak = 0;
      // The boundary tick belongs to neither day: drop it rather than credit
      // the finished day's last fraction to the new one.
      this.last = now;
      return { snapshot: this.snapshot(), rolledFrom };
    }

    const delta = this.last === null ? 0 : Math.max(0, (now - this.last) / 1000);
    this.last = now;
    const policy = this.policy();
    const idleSec = Math.max(5, policy.idleSec);
    const awaySec = Math.max(idleSec + 1, policy.awaySec);

    if (!input.visible || !input.focused) {
      this.activity = "away";
      this.creditAway(delta, awaySec);
      this.continuous = 0;
      return { snapshot: this.snapshot(), rolledFrom };
    }

    if (delta > GAP_SEC) {
      // Sleep, hibernate or a frozen window: the gap is rest, never reading.
      this.activity = "away";
      this.creditAway(delta, awaySec);
      this.continuous = 0;
      return { snapshot: this.snapshot(), rolledFrom };
    }

    if (input.breaking) {
      // A break screen is not reading. It is also not yet rest: only a
      // completed break ends the stretch (see breakEnded).
      this.activity = "away";
      this.silentRun = 0;
      return { snapshot: this.snapshot(), rolledFrom };
    }

    const silent = Math.max(0, (now - input.lastInputAt) / 1000);
    if (silent >= awaySec) {
      this.activity = "away";
      this.creditAway(delta, awaySec);
      this.continuous = 0;
      return { snapshot: this.snapshot(), rolledFrom };
    }
    if (silent >= idleSec) {
      this.activity = "idle";
      this.log.idleSec += delta;
      this.silentRun += delta;
      // Long idle runs are not interruptions, but they are not a stretch either.
      if (this.silentRun >= awaySec) this.continuous = 0;
      return { snapshot: this.snapshot(), rolledFrom };
    }

    this.activity = "active";
    this.log.activeSec += delta;
    this.session += delta;
    this.continuous += delta;
    this.sinceBreak += delta;
    this.silentRun = 0;
    this.countedInterruption = false;
    this.log.longestStretchSec = Math.max(this.log.longestStretchSec, this.continuous);
    return { snapshot: this.snapshot(), rolledFrom };
  }

  private creditAway(delta: number, awaySec: number): void {
    this.log.awaySec += delta;
    this.silentRun += delta;
    if (this.silentRun >= awaySec && !this.countedInterruption) {
      this.countedInterruption = true;
      this.log.interruptions += 1;
    }
  }
}