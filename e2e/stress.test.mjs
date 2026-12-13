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

const blankVisible = (page) => page.evaluate(() => {
  const host = document.getElementById("viewport").getBoundingClientRect();
  return [...document.querySelectorAll(".page")].filter((p) => {
    const r = p.getBoundingClientRect();
    return r.bottom > host.top && r.top < host.bottom && !p.querySelector("canvas");
  }).map((p) => p.dataset.page);
});

test("STRESS: rapid zoom in/out on a 400-page book never leaves blank pages and bounds memory", async () => {
  const { browser, page, errors } = await fresh("large-textbook.pdf");
  try {
    await page.evaluate(() => window.__lumen.viewer.goToPage(120, false));
    await settle(page, 600);
    for (let i = 0; i < 24; i++) {
      await page.evaluate((n) => window.__lumen.viewer.zoomBy(n % 2 ? 1.25 : 0.8), i);
      await page.waitForTimeout(40);
    }
    await settle(page, 2500);
    assert.deepEqual(await blankVisible(page), []);
    const s = await page.evaluate(() => window.__lumen.viewer.stats());
    assert.ok(s.live <= 14, `live canvases ${s.live} exceeds bound`);
    const cur = await page.evaluate(() => window.__lumen.state.doc.page);
    assert.ok(Math.abs(cur - 120) <= 2, `zoom lost the reading position (page ${cur}, expected ~120)`);
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await browser.close(); }
});

test("STRESS: random jumps and fast scrolling in a 1500-page file", async () => {
  const { browser, page, errors } = await fresh("many-pages.pdf");
  try {
    for (let i = 0; i < 40; i++) {
      await page.evaluate((n) => window.__lumen.viewer.goToPage(1 + ((n * 389) % 1500), false), i);
      await page.waitForTimeout(30);
    }
    await settle(page, 2500);
    assert.deepEqual(await blankVisible(page), []);
    assert.ok((await page.evaluate(() => window.__lumen.viewer.stats().live)) <= 14);
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await browser.close(); }
});

test("STRESS: switching documents repeatedly (incl. a damaged one) leaves a consistent viewer", async () => {
  const { browser, page, errors } = await launch();
  try {
    for (const f of ["en-small.pdf", "large-textbook.pdf", "damaged-garbage.pdf", "fa-rtl.pdf", "mixed-sizes.pdf"]) {
      await openPdf(page, f);
      await page.waitForTimeout(f.startsWith("damaged") ? 1500 : 700);
    }
    await settle(page, 1500);
    const info = await page.evaluate(() => ({
      title: window.__lumen.state.doc?.record?.title,
      pages: document.querySelectorAll(".page").length,
      expected: window.__lumen.state.doc?.numPages,
      busy: !!document.querySelector(".busy:not([hidden])"),
    }));
    assert.equal(info.pages, info.expected);
    assert.equal(info.busy, false);
    assert.deepEqual(await blankVisible(page), []);
  } finally { await browser.close(); }
});

test("STRESS: scanned (image-only) and image-heavy files render", async () => {
  for (const f of ["scanned.pdf", "images.pdf"]) {
    const { browser, page } = await fresh(f);
    try {
      assert.deepEqual(await blankVisible(page), [], f);
    } finally { await browser.close(); }
  }
});

test("STRESS: Persian RTL document keeps selectable text in the text layer", async () => {
  const { browser, page } = await fresh("fa-rtl.pdf");
  try {
    const text = await page.evaluate(() => document.querySelector(".page .textLayer")?.textContent || "");
    assert.match(text, /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/);
  } finally { await browser.close(); }
});
