import test from "node:test";
import assert from "node:assert/strict";
import { launch, openPdf, waitDocument, settle } from "./lib.mjs";

async function fresh(file) {
  const ctx = await launch();
  await openPdf(ctx.page, file);
  await waitDocument(ctx.page);
  await settle(ctx.page);
  return ctx;
}

const overlayShown = (page) => page.evaluate(() => !document.getElementById("break").hidden);

test("BREAKS: mandatory break appears on time, ignores unrelated settings changes, cannot be dismissed, ends by itself", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    const t0 = Date.now();
    await page.evaluate(() => window.__lumen.updateSettings({ breaksEnabled: true, breakIntervalMin: 10 / 60, breakDurationSec: 5, breakSkippable: false }));
    // Fiddle with unrelated settings every second — this used to postpone the break indefinitely.
    let shownAt = null;
    for (let i = 0; i < 20 && shownAt === null; i++) {
      await page.evaluate((n) => window.__lumen.updateSettings({ brightness: 80 + (n % 10), warmth: 10 + (n % 5) }), i);
      await page.waitForTimeout(1000);
      if (await overlayShown(page)) shownAt = (Date.now() - t0) / 1000;
    }
    assert.ok(shownAt !== null, "break never appeared");
    assert.ok(shownAt >= 9 && shownAt <= 14, `break appeared after ${shownAt}s, expected ≈10s`);
    // Not dismissible: Escape / Enter, no skip button.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Enter");
    assert.equal(await overlayShown(page), true);
    assert.equal(await page.evaluate(() => document.getElementById("break-skip").hidden), true);
    const count = Number(await page.textContent("#break-count"));
    assert.ok(count >= 1 && count <= 5, `countdown ${count}`);
    // Ends after the configured length.
    await page.waitForTimeout(5500);
    assert.equal(await overlayShown(page), false);
    const snap = await page.evaluate(() => window.__lumen.breakSnapshot());
    assert.equal(snap.phase, "working");
    assert.equal(snap.completed, 1);
    assert.ok(snap.workedSec < 3, "work clock restarts after the break");
  } finally { await browser.close(); }
});

test("BREAKS: when skipping is enabled the break can be skipped", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    await page.evaluate(() => window.__lumen.updateSettings({ breaksEnabled: true, breakIntervalMin: 10 / 60, breakDurationSec: 30, breakSkippable: true }));
    await page.waitForFunction(() => !document.getElementById("break").hidden, null, { timeout: 16000 });
    assert.equal(await page.evaluate(() => document.getElementById("break-skip").hidden), false);
    await page.click("#break-skip");
    assert.equal(await overlayShown(page), false);
    assert.equal((await page.evaluate(() => window.__lumen.breakSnapshot())).completed, 0);
  } finally { await browser.close(); }
});

test("BREAKS: no break while no document is open; manual break works", async () => {
  const { browser, page } = await launch();
  try {
    await page.evaluate(() => window.__lumen.updateSettings({ breaksEnabled: true, breakIntervalMin: 10 / 60, breakDurationSec: 5 }));
    await page.waitForTimeout(12500);
    assert.equal(await overlayShown(page), false);
    await page.evaluate(() => window.__lumen.actions.startBreak());
    assert.equal(await overlayShown(page), true);
  } finally { await browser.close(); }
});

test("BREAKS: the break follows a timed eye-care script and the button counts down", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    await page.evaluate(() => window.__lumen.updateSettings({ breaksEnabled: true, breakDurationSec: 20, breakSkippable: true }));
    await page.evaluate(() => window.__lumen.actions.startBreak());
    assert.equal(await overlayShown(page), true);
    const first = await page.textContent("#break-step");
    assert.ok(first.includes("·"), `phase label: ${first}`);
    await page.waitForTimeout(9000); // past the far-focus phase of a 20-second break
    const second = await page.textContent("#break-step");
    assert.notEqual(second.split("·")[0], first.split("·")[0], "the break moves on to its next phase");
    const title = await page.getAttribute("#break-now", "title");
    assert.ok((title || "").includes("·"), `break button label: ${title}`);
  } finally { await browser.close(); }
});
