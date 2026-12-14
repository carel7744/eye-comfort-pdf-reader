import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/core/types";
import type { Settings } from "../src/core/types";
import { BUILTIN_PROFILES, applyProfile, matchProfile, profileById, profileFromSettings, sanitizePatch } from "../src/core/profiles";

describe("reading profiles", () => {
  it("has five built-in profiles with unique ids", () => {
    expect(BUILTIN_PROFILES.map((profile) => profile.id)).toEqual(["standard", "deep-focus", "eye-comfort", "long-study", "night"]);
  });

  it("never turns breaks off and always keeps a sane 20-20-20 baseline", () => {
    for (const profile of BUILTIN_PROFILES) {
      expect(profile.patch.breaksEnabled).toBe(true);
      expect(profile.patch.breakIntervalMin).toBeGreaterThanOrEqual(10);
      expect(profile.patch.breakDurationSec).toBeGreaterThanOrEqual(10);
      expect(profile.patch.longBreakEvery).toBeGreaterThanOrEqual(2);
    }
  });

  it("applies a profile without touching anything outside its patch", () => {
    const before: Settings = { ...DEFAULT_SETTINGS, lang: "fa", highlightColors: ["#111111"] };
    const night = profileById("night");
    expect(night).not.toBeNull();
    const after = applyProfile(before, night!);
    expect(after.brightness).toBe(62);
    expect(after.warmth).toBe(45);
    expect(after.lang).toBe("fa");
    expect(after.highlightColors).toEqual(["#111111"]);
    // The original object is untouched.
    expect(before.brightness).toBe(DEFAULT_SETTINGS.brightness);
  });

  it("ignores settings a stored profile is not allowed to change", () => {
    const smuggled = sanitizePatch({ lang: "fa", highlightColors: [], brightness: 70 } as Partial<Settings>);
    expect(smuggled).toEqual({ brightness: 70 });
  });

  it("recognises the built-in profile the settings currently match", () => {
    expect(matchProfile(DEFAULT_SETTINGS)).toBe("standard");
    const night = applyProfile(DEFAULT_SETTINGS, profileById("night")!);
    expect(matchProfile(night)).toBe("night");
    expect(matchProfile({ ...DEFAULT_SETTINGS, brightness: 87 })).toBeNull();
  });

  it("round-trips a custom profile", () => {
    const current: Settings = { ...DEFAULT_SETTINGS, brightness: 66, readingWidth: 72, theme: "sepia" };
    const custom = profileFromSettings("my-profile", "My reading", current);
    expect(custom.name).toBe("My reading");
    expect(applyProfile(DEFAULT_SETTINGS, custom)).toEqual(current);
    expect(profileById("my-profile", [custom])?.id).toBe("my-profile");
    expect(profileById("nope")).toBeNull();
  });
});