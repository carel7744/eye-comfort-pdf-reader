// Starts the production preview server, runs every e2e/*.test.mjs, stops it.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "./lib.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".test.mjs")).map((f) => path.join(dir, f));
const only = process.argv[2];
const stop = await serve();
const result = spawnSync(process.execPath,
  ["--test", "--test-concurrency=1", "--test-timeout=180000", ...files.filter((f) => !only || f.includes(only))],
  { stdio: "inherit" });
stop();
process.exit(result.status ?? 1);
