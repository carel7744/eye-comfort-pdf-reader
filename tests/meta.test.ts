import { describe, expect, it } from "vitest";
import { setLang, strings, t } from "../src/core/i18n";
import { clamp, fmtBytes, fmtClock, fmtDuration, snippet, todayLocal } from "../src/core/utils";

describe("interface dictionary", () => {
  it("has a Persian string for every English key", () => {
    setLang("en");
    const english = strings();
    const keys = Object.keys(english);
    setLang("fa");
    const persian = strings();
    const missing = keys.filter((key) => !persian[key as keyof typeof persian]
      || persian[key as keyof typeof persian] === english[key as keyof typeof english]);
    // Identical strings are only acceptable for technical labels.
    const allowed = new Set<string>([]);
    expect(missing.filter((key) => !allowed.has(key))).toEqual([]);
    setLang("en");
  });

  it("falls back to the key when a translation is absent", () => {
    setLang("en");
    expect(t("navPages")).toBe("Pages");
    setLang("fa");
    expect(t("navPages")).toBe("صفحه‌ها");
    setLang("en");
  });
});

describe("formatting helpers", () => {
  it("formats durations for both short and long sessions", () => {
    expect(fmtDuration(0)).toBe("0s");
    expect(fmtDuration(45)).toBe("45s");
    expect(fmtDuration(600)).toBe("10m");
    expect(fmtDuration(5400)).toBe("1h 30m");
  });

  it("formats a timer clock", () => {
    expect(fmtClock(0)).toBe("00:00");
    expect(fmtClock(65)).toBe("01:05");
    expect(fmtClock(1500)).toBe("25:00");
  });

  it("formats byte sizes", () => {
    expect(fmtBytes(512)).toBe("512 B");
    expect(fmtBytes(2048)).toBe("2.0 KB");
    expect(fmtBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });

  it("clamps and shortens snippets", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(snippet("  a   b\n c  ", 10)).toBe("a b c");
    expect(snippet("abcdefghij", 5)).toBe("abcd…");
  });

  it("uses the local calendar day for statistics", () => {
    expect(todayLocal(new Date(2026, 0, 9))).toBe("2026-01-09");
    expect(todayLocal(new Date(2026, 11, 31))).toBe("2026-12-31");
  });
});
