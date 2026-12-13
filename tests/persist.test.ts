import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushWrites, persist, persistState, setPersistErrorHandler } from "../src/core/store";
import { debounce } from "../src/core/utils";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("durable write queue", () => {
  it("runs writes strictly in order even when an earlier one is slower", async () => {
    const log: string[] = [];
    const slow = persist("a", () => new Promise((r) => setTimeout(() => { log.push("a"); r(0); }, 100)));
    const fast = persist("b", async () => { log.push("b"); });
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all([slow, fast]);
    expect(log).toEqual(["a", "b"]);
  });

  it("retries a failing write and reports success when a retry works", async () => {
    let tries = 0;
    const p = persist("flaky", async () => { if (++tries < 3) throw new Error("locked"); });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toBe(true);
    expect(tries).toBe(3);
  });

  it("tells the user when a write cannot be saved, and keeps going", async () => {
    const failures: string[] = [];
    setPersistErrorHandler((label) => failures.push(label));
    const before = persistState.failed;
    const bad = persist("doomed", async () => { throw new Error("disk full"); });
    const good = persist("after", async () => {});
    await vi.advanceTimersByTimeAsync(5000);
    expect(await bad).toBe(false);
    expect(await good).toBe(true);
    expect(failures).toEqual(["doomed"]);
    expect(persistState.failed).toBe(before + 1);
    setPersistErrorHandler(() => {});
  });

  it("flushWrites waits for everything queued", async () => {
    let done = false;
    void persist("x", () => new Promise((r) => setTimeout(() => { done = true; r(0); }, 200)));
    const flushed = flushWrites();
    await vi.advanceTimersByTimeAsync(400);
    await flushed;
    expect(done).toBe(true);
  });
});

describe("debounce", () => {
  it("coalesces calls and flush() runs the pending call immediately", () => {
    const fn = vi.fn();
    const d = debounce(fn, 350);
    d(); d(); d();
    expect(fn).not.toHaveBeenCalled();
    d.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("flush() with nothing pending does nothing; cancel() drops the call", () => {
    const fn = vi.fn();
    const d = debounce(fn, 100);
    d.flush();
    d(); d.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).not.toHaveBeenCalled();
  });
});
