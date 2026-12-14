/**
 * Break and focus clocks as pure, deterministic state machines.
 *
 * Nothing here touches the DOM, `setTimeout` or `Date.now()`: callers pass the
 * current time in, so the behaviour is unit-tested with a fake clock and is
 * immune to timer throttling (hidden windows, sleep/resume, busy main thread).
 *
 * Rules
 *  - Work time accrues only while the reader is *active* (document open and
 *    window visible) and not in a break. Break time and away time are never
 *    reading time.
 *  - Changing settings never restarts the work clock; the new interval simply
 *    applies to the time already worked.
 *  - Being away for at least one break length counts as rest: the work clock
 *    restarts when the reader comes back.
 *  - A gap between ticks longer than `GAP_SEC` (sleep, hibernate, a frozen
 *    tab) is treated as being away, never as work.
 *  - Breaks are mandatory unless the policy says `skippable`.
 */

export const GAP_SEC = 30;

export interface BreakPolicy {
  enabled: boolean;
  intervalSec: number;
  breakSec: number;
  longBreakSec: number;
  /** Every n-th break is the long one (0 = never). */
  longEvery: number;
  skippable: boolean;
  /**
   * Continuous work without a completed break after which the next break is
   * made long even if the counter says otherwise (0 = no such guard).
   */
  stretchLimitSec?: number;
}

export type BreakPhase = "off" | "working" | "break";

export interface BreakSnapshot {
  phase: BreakPhase;
  workedSec: number;
  untilBreakSec: number;
  breakLeftSec: number;
  breakTotalSec: number;
  long: boolean;
  /** Breaks completed so far. */
  completed: number;
  /** Continuous work since the last completed break. */
  stretchSec: number;
  /** The reader paused the break system (the work clock is frozen). */
  paused: boolean;
}

export interface BreakTickResult {
  /** A break just began. */
  started?: { long: boolean; seconds: number };
  /** The running break just ended (completed or skipped). */
  finished?: { skipped: boolean };
}

export class BreakScheduler {
  private last: number | null = null;
  private worked = 0;
  private away = 0;
  private phase: BreakPhase = "working";
  private deadline = 0;
  private total = 0;
  private long = false;
  private completed = 0;
  private stretch = 0;
  private paused = false;

  constructor(private readonly policy: () => BreakPolicy) {}

  /** Advance the clock to `now`. `active` = a document is open and the window is visible. */
  tick(now: number, active: boolean): BreakTickResult {
    const policy = this.policy();
    const result: BreakTickResult = {};
    const delta = this.last === null ? 0 : Math.max(0, (now - this.last) / 1000);
    this.last = now;

    if (this.phase === "break") {
      if (now >= this.deadline) {
        this.endBreak(false);
        result.finished = { skipped: false };
      }
      return result;
    }

    // Paused by the reader: no work accrues, and the paused gap is not a rest
    // either, so the stretch and the break clock simply stand still.
    if (this.paused) return result;

    if (!policy.enabled) {
      this.worked = 0;
      this.away = 0;
      this.stretch = 0;
      return result;
    }

    if (!active || delta > GAP_SEC) {
      this.away += delta;
      return result;
    }

    // Back at the book. A long enough absence was a rest in its own right.
    if (this.away >= Math.max(policy.breakSec, 5)) {
      this.worked = 0;
      this.stretch = 0;
    }
    this.away = 0;
    this.worked += delta;
    this.stretch += delta;

    if (this.worked >= Math.max(10, policy.intervalSec)) {
      result.started = this.begin(now, undefined, policy);
    }
    return result;
  }

  /** Start a break right now (manual "take a break", or after a focus session). */
  startNow(now: number, long?: boolean): { long: boolean; seconds: number } | null {
    if (this.phase === "break") return null;
    return this.begin(now, long, this.policy());
  }

  /** Freeze the work clock (the reader asked to pause reminders). */
  pause(): void {
    this.paused = true;
  }

  /** Resume without crediting the paused gap as work or as rest. */
  resume(now: number): void {
    this.paused = false;
    this.last = now;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Postpone the next break by `seconds` of work, e.g. because the reader is in
   * the middle of an annotation. Never shortens the remaining work time.
   */
  defer(seconds: number): void {
    if (this.phase === "break" || seconds <= 0) return;
    this.worked = Math.max(0, this.worked - seconds);
  }

  /** Skip the running break; only allowed when the policy says so. */
  skip(): boolean {
    if (this.phase !== "break" || !this.policy().skippable) return false;
    this.endBreak(true);
    return true;
  }

  snapshot(now: number): BreakSnapshot {
    const policy = this.policy();
    const breakLeft = this.phase === "break" ? Math.max(0, Math.ceil((this.deadline - now) / 1000)) : 0;
    return {
      phase: this.phase === "break" ? "break" : policy.enabled ? "working" : "off",
      workedSec: this.worked,
      untilBreakSec: Math.max(0, Math.max(10, policy.intervalSec) - this.worked),
      breakLeftSec: breakLeft,
      breakTotalSec: this.total,
      long: this.long,
      completed: this.completed,
      stretchSec: this.stretch,
      paused: this.paused,
    };
  }

  private begin(now: number, forceLong: boolean | undefined, policy: BreakPolicy): { long: boolean; seconds: number } {
    const limit = Math.max(0, policy.stretchLimitSec ?? 0);
    const overdue = limit > 0 && this.stretch >= limit;
    // `completed` counts breaks already finished, so the break starting now
    // is number completed+1: with longEvery=3 the 3rd, 6th, … are long.
    const long = forceLong ?? (overdue || (policy.longEvery > 0 && (this.completed + 1) % policy.longEvery === 0));
    const seconds = long ? Math.max(30, policy.longBreakSec) : Math.max(5, policy.breakSec);
    this.phase = "break";
    this.long = long;
    this.total = seconds;
    this.deadline = now + seconds * 1000;
    return { long, seconds };
  }

  private endBreak(skipped: boolean): void {
    this.phase = "working";
    this.worked = 0;
    this.away = 0;
    // A skipped break is not a rest: the stretch keeps counting towards the
    // limit, so the next break is the longer one.
    if (!skipped) {
      this.completed += 1;
      this.stretch = 0;
    }
  }
}

/** Focus (pomodoro-style) countdown that survives throttled timers and pauses during breaks. */
export class FocusClock {
  private remainingMs: number;
  private endsAt: number | null = null;

  constructor(private totalSec: number) {
    this.remainingMs = totalSec * 1000;
  }

  get running(): boolean {
    return this.endsAt !== null;
  }

  get total(): number {
    return this.totalSec;
  }

  /** Change the session length; only applies while stopped. */
  setTotal(totalSec: number): void {
    if (this.running) return;
    this.totalSec = totalSec;
    this.remainingMs = totalSec * 1000;
  }

  start(now: number): void {
    if (this.running) return;
    if (this.remainingMs <= 0) this.remainingMs = this.totalSec * 1000;
    this.endsAt = now + this.remainingMs;
  }

  pause(now: number): void {
    if (this.endsAt === null) return;
    this.remainingMs = Math.max(0, this.endsAt - now);
    this.endsAt = null;
  }

  reset(): void {
    this.endsAt = null;
    this.remainingMs = this.totalSec * 1000;
  }

  remaining(now: number): number {
    const ms = this.endsAt === null ? this.remainingMs : Math.max(0, this.endsAt - now);
    return Math.ceil(ms / 1000);
  }

  /** True exactly once, when a running session reaches zero. */
  completeIfDue(now: number): boolean {
    if (this.endsAt === null || now < this.endsAt) return false;
    this.endsAt = null;
    this.remainingMs = 0;
    return true;
  }
}
