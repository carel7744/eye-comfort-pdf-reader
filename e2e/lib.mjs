// Shared helpers for the real-browser tests (Playwright library + node:test).
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const FIX = (name) => path.join(ROOT, "test", "fixtures", name);
export const URL_BASE = process.env.LUMEN_URL || "http://localhost:4173/?e2e";

export async function launch(opts = {}) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--no-sandbox", "--font-render-hinting=none"],
  });
  const context = await browser.newContext({
    viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
    deviceScaleFactor: opts.dpr ?? 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  if (opts.beforeGoto) await opts.beforeGoto(page);
  await page.goto(URL_BASE, { waitUntil: "networkidle" });
  return { browser, context, page, errors };
}

export async function openPdf(page, file) {
  await page.evaluate(() => {
    // Make sure the hidden file input exists (it is created lazily).
    window.__lumen.actions.openPdf();
  }).catch(() => {});
  const input = await page.waitForSelector("#file-input", { state: "attached" });
  await input.setInputFiles(FIX(file));
}

export async function waitDocument(page, timeout = 30000) {
  await page.waitForFunction(() => window.__lumen.state.doc !== null, null, { timeout });
  await page.waitForSelector(".page canvas", { timeout });
}

export async function settle(page, ms = 700) {
  await page.waitForTimeout(ms);
  await page.waitForFunction(() => {
    const v = window.__lumen.viewer;
    return !v.isBusy || !v.isBusy();
  }, null, { timeout: 20000 }).catch(() => {});
}

export const state = (page, fn, arg) => page.evaluate(fn, arg);

export async function serve() {
  if (process.env.LUMEN_URL) return () => {};
  const child = spawn("npx", ["vite", "preview", "--port", "4173", "--strictPort"], {
    cwd: ROOT, stdio: "ignore",
  });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try { const r = await fetch("http://localhost:4173/"); if (r.ok) break; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return () => child.kill();
}
