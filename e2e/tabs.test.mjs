import test from "node:test";
import assert from "node:assert/strict";
import { launch, openPdf, waitDocument, settle, FIX } from "./lib.mjs";

test("TABS: opening two files keeps both, switching restores page, closing falls back", async () => {
  const { browser, page } = await launch();
  try {
    // Open two PDFs at once through the file input.
    await page.evaluate(() => window.__lumen.actions.openPdf()).catch(() => {});
    const input = await page.waitForSelector("#file-input", { state: "attached" });
    await input.setInputFiles([FIX("en-small.pdf"), FIX("fa-rtl.pdf")]);
    await page.waitForFunction(() => window.__lumen.state.tabs.length === 2, null, { timeout: 30000 });
    await waitDocument(page);
    await settle(page);

    const titles = await page.evaluate(() => window.__lumen.state.tabs.map((t) => t.record.title));
    assert.equal(titles.length, 2, `both files kept as tabs: ${titles}`);
    const strip = await page.evaluate(() => ({
      hidden: document.getElementById("doc-tabs").hidden,
      tabs: document.querySelectorAll("#doc-tabs .tab").length,
    }));
    assert.equal(strip.hidden, false, "tab strip visible with two documents");
    assert.equal(strip.tabs, 2);

    // Move the active (second) document to page 2 and switch away at once,
    // mid smooth-scroll: the destination page must still be the tab's page.
    await page.evaluate(() => window.__lumen.actions.goToPage(2));
    const secondId = await page.evaluate(() => window.__lumen.state.doc.record.id);
    await page.click("#doc-tabs .tab:first-child .tab__label");
    await page.waitForFunction((id) => window.__lumen.state.doc.record.id !== id, secondId, { timeout: 20000 });
    await settle(page);
    const firstTitle = await page.evaluate(() => window.__lumen.state.doc.record.title);
    assert.equal(firstTitle, titles[0]);

    // Switch back: page 2 must be restored for that tab.
    await page.click("#doc-tabs .tab:last-child .tab__label");
    await page.waitForFunction((id) => window.__lumen.state.doc.record.id === id, secondId, { timeout: 20000 });
    await settle(page);
    assert.equal(await page.evaluate(() => window.__lumen.state.doc.page), 2, "per-tab page restored");

    // Close the active tab: the other document becomes active, strip hides.
    await page.click("#doc-tabs .tab:last-child .tab__close");
    await page.waitForFunction(() => window.__lumen.state.tabs.length === 1, null, { timeout: 20000 });
    await settle(page);
    assert.equal(await page.evaluate(() => window.__lumen.state.doc.record.title), titles[0]);
    assert.equal(await page.evaluate(() => window.__lumen.state.doc.page), 1, "first tab page not overwritten by switch");
    assert.equal(await page.evaluate(() => document.getElementById("doc-tabs").hidden), true);
  } finally { await browser.close(); }
});

test("ANKI: flashcards panel exports an Anki TSV download", async () => {
  const { browser, page } = await launch();
  try {
    await openPdf(page, "en-small.pdf");
    await waitDocument(page);
    await settle(page);
    await page.evaluate(() => {
      window.__lumen.state.cards.push({
        id: "e2e-card", docId: null, page: 1, front: "Front?", back: "Back.",
        source: "e2e", known: 0, unknown: 0, lastReviewed: null, createdAt: Date.now(),
      });
      window.__lumen.actions.setPanel("cards");
    });
    const button = page.locator("#panel-body button", { hasText: "Anki" });
    await button.waitFor({ timeout: 10000 });
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    assert.match(download.suggestedFilename(), /\.tsv$/);
    const path = await download.path();
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(path, "utf8");
    assert.ok(text.includes("Front?\tBack.\tlumen"), `TSV row present: ${JSON.stringify(text)}`);
  } finally { await browser.close(); }
});

test("BRUSH: chosen pen colour reaches the stroke (not hard-coded red)", async () => {
  const { browser, page } = await launch();
  try {
    await openPdf(page, "en-small.pdf");
    await waitDocument(page);
    await settle(page);
    await page.evaluate(() => {
      window.__lumen.state.brushColor = "#1d7a4f";
      window.__lumen.actions.setTool("pen");
    });
    await page.waitForSelector('.page[data-page="1"] .page__ink');
    const box = await page.evaluate(() => {
      const r = document.querySelector('.page[data-page="1"] .page__ink').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    await page.mouse.move(box.x + box.w * 0.2, box.y + box.h * 0.3);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.w * (0.2 + i * 0.05), box.y + box.h * 0.3);
    await page.mouse.up();
    const colors = await page.evaluate(() => window.__lumen.state.doc.marks.strokes.map((s) => s.color));
    assert.deepEqual(colors, ["#1d7a4f"]);
  } finally { await browser.close(); }
});
