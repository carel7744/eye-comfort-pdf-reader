import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_VERSION, migrateSettings } from "../src/core/types";

describe("settings migration", () => {
  it("fresh install gets current defaults, stamped current", () => {
    const { settings, migrated } = migrateSettings({});
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(settings.settingsVersion).toBe(SETTINGS_VERSION);
    expect(settings.longBreakEvery).toBe(3);
    expect(migrated).toBe(true); // stamp is persisted once
  });

  it("pre-v2 blob with the old default 4 moves to 3, once", () => {
    const { settings, migrated } = migrateSettings({ longBreakEvery: 4 });
    expect(migrated).toBe(true);
    expect(settings.longBreakEvery).toBe(3);
    expect(settings.settingsVersion).toBe(SETTINGS_VERSION);
  });

  it("pre-v2 blob with a deliberate non-default value keeps it", () => {
    for (const value of [2, 5, 6, 12]) {
      const { settings } = migrateSettings({ longBreakEvery: value });
      expect(settings.longBreakEvery).toBe(value);
    }
  });

  it("current-version blob is untouched, so choosing 4 again sticks", () => {
    const raw = { settingsVersion: SETTINGS_VERSION, longBreakEvery: 4, theme: "sepia" };
    const { settings, migrated } = migrateSettings(raw);
    expect(migrated).toBe(false);
    expect(settings.longBreakEvery).toBe(4);
    expect(settings.theme).toBe("sepia");
  });

  it("other stored values survive migration", () => {
    const { settings } = migrateSettings({ longBreakEvery: 4, lang: "fa", brightness: 70 });
    expect(settings.lang).toBe("fa");
    expect(settings.brightness).toBe(70);
  });
});
