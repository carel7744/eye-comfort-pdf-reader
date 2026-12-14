import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/core/types";

const camel = (s: string): string => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const rust = readFileSync(new URL("../crates/reader-core/src/model.rs", import.meta.url), "utf8");

describe("TypeScript ↔ Rust contract", () => {
  it("Settings has exactly the same fields in both languages (a missing field would be silently dropped on save)", () => {
    const body = /pub struct Settings \{([\s\S]*?)\n\}/.exec(rust)![1];
    const rustFields = [...body.matchAll(/pub (\w+):/g)].map((m) => camel(m[1])).sort();
    expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual(rustFields);
  });

  it("default values agree for scalar settings", () => {
    const body = /impl Default for Settings \{[\s\S]*?Settings \{([\s\S]*?)\n        \}\n    \}/.exec(rust)![1];
    const rustDefaults = new Map<string, string>();
    for (const m of body.matchAll(/(\w+):\s*([^,\n]+),/g)) rustDefaults.set(camel(m[1]), m[2].trim());
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (Array.isArray(value)) continue;
      const r = rustDefaults.get(key);
      expect(r, `Rust default for ${key}`).toBeDefined();
      const expected = typeof value === "string" ? `"${value}".into()` : String(value);
      const normalised = (r === "None" ? "null" : r!).replace(/\.0$/, "");
      expect(normalised, key).toBe(expected.replace(/\.0$/, ""));
    }
  });
});
