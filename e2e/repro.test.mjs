import test from "node:test";
import assert from "node:assert/strict";
import { launch, openPdf, waitDocument, settle } from "./lib.mjs";

async function fresh(file, opts) {
  const ctx = await launch(opts);
  await openPdf(ctx.page, file);
  await waitDocument(ctx.page);
  await settle(ctx.page);
  return ctx;
}

test("BUG-ZOOM: after zooming, visible canvases are re-rendered at the new scale (not stretched)", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    const sharp = () => page.evaluate(() => {
      const c = document.querySelector(".page canvas");
      return c.width / c.clientWidth;
    });
    const before = await sharp();
    await page.evaluate(() => window.__lumen.viewer.zoomBy(2));
    await settle(page, 1200);
    const after = await sharp();
    assert.ok(after >= Math.min(before * 0.95, 1.5), `canvas density fell from ${before.toFixed(2)} to ${after.toFixed(2)} (stretched bitmap)`);
  } finally { await browser.close(); }
});

test("BUG-HLPAGE: a highlight made on a lower visible page is stored on that page", async () => {
  const { browser, page } = await fresh("en-small.pdf", { height: 700 });
  try {
    // Page 1 is "current"; page 2's first lines are visible at the bottom.
    await page.evaluate(() => {
      const v = window.__lumen.viewer;
      v.goToPage(1, false);
    });
    await settle(page, 400);
    const picked = await page.evaluate(() => {
      const p2 = document.querySelector('.page[data-page="2"]');
      p2.scrollIntoView({ block: "start" });
      const host = document.getElementById("viewport");
      host.scrollTop = p2.offsetTop - host.clientHeight * 0.75; // page 2 only partly visible
      return p2.offsetTop;
    });
    await settle(page, 900);
    const result = await page.evaluate(async () => {
      const L = window.__lumen;
      const span = [...document.querySelectorAll('.page[data-page="2"] .textLayer span')].find((s) => (s.textContent || "").length > 20);
      if (!span) return { error: "no span" };
      const r = document.createRange(); r.selectNodeContents(span);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      document.dispatchEvent(new Event("selectionchange"));
      await new Promise((res) => setTimeout(res, 120));
      const current = L.state.doc.page;
      L.actions.highlightSelection("#f4d06f");
      const h = L.state.doc.marks.highlights.at(-1);
      return { current, page: h?.page };
    });
    assert.equal(result.page, 2, `highlight stored on page ${result.page} (current page was ${result.current})`);
  } finally { await browser.close(); }
});

test("BUG-MIXED: pages of different sizes keep their own proportions", async () => {
  const { browser, page } = await fresh("mixed-sizes.pdf");
  try {
    await page.waitForTimeout(1500);
    const sizes = await page.evaluate(() => [...document.querySelectorAll(".page")].map((p) => p.getBoundingClientRect()).map((r) => r.height / r.width));
    const expected = [842 / 595, 792 / 612, 595 / 842, 595 / 420, 1, 842 / 595];
    sizes.forEach((ratio, i) => assert.ok(Math.abs(ratio - expected[i]) < 0.02, `page ${i + 1}: ratio ${ratio.toFixed(3)} expected ${expected[i].toFixed(3)}`));
  } finally { await browser.close(); }
});

test("BUG-ROTATE: rotated pages are laid out with their displayed orientation", async () => {
  const { browser, page } = await fresh("rotated.pdf");
  try {
    await page.waitForTimeout(1200);
    const ratios = await page.evaluate(() => [...document.querySelectorAll(".page")].map((p) => { const r = p.getBoundingClientRect(); return r.height / r.width; }));
    const portrait = 792 / 612;
    const expected = [portrait, 1 / portrait, portrait, 1 / portrait];
    ratios.forEach((r, i) => assert.ok(Math.abs(r - expected[i]) < 0.02, `page ${i + 1}: ${r.toFixed(3)} vs ${expected[i].toFixed(3)}`));
  } finally { await browser.close(); }
});

test("BUG-FASTSCROLL: after a fast scroll through a big book, every visible page ends up rendered", async () => {
  const { browser, page } = await fresh("large-textbook.pdf");
  try {
    for (let i = 0; i < 40; i++) {
      await page.evaluate((n) => { document.getElementById("viewport").scrollTop += 2500 * (n % 3 ? 1 : -1); }, i);
      await page.waitForTimeout(25);
    }
    await settle(page, 2500);
    const blank = await page.evaluate(() => {
      const host = document.getElementById("viewport").getBoundingClientRect();
      return [...document.querySelectorAll(".page")].filter((p) => {
        const r = p.getBoundingClientRect();
        return r.bottom > host.top && r.top < host.bottom && !p.querySelector("canvas");
      }).map((p) => p.dataset.page);
    });
    assert.deepEqual(blank, [], `visible pages without a canvas: ${blank}`);
  } finally { await browser.close(); }
});

test("BUG-DAMAGED: a damaged PDF reports an error and the reader stays usable", async () => {
  const { browser, page } = await launch();
  try {
    await openPdf(page, "damaged-garbage.pdf");
    await page.waitForTimeout(2500);
    const stuck = await page.evaluate(() => ({
      busy: document.body.dataset.busy,
      overlayBusy: !!document.querySelector(".busy:not([hidden])"),
      doc: window.__lumen.state.doc,
      empty: document.getElementById("empty-state").hidden,
    }));
    assert.equal(stuck.doc, null);
    assert.equal(stuck.empty, false, "welcome card should still be visible");
    assert.equal(stuck.overlayBusy, false, "loading overlay must not remain");
    await openPdf(page, "en-small.pdf");
    await waitDocument(page);
  } finally { await browser.close(); }
});
