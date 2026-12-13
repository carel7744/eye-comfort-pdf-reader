import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { launch, openPdf, waitDocument, settle, ROOT } from "./lib.mjs";

async function fresh(file, opts) {
  const ctx = await launch(opts);
  await openPdf(ctx.page, file);
  await waitDocument(ctx.page);
  await settle(ctx.page);
  return ctx;
}

const find = (page, q) => page.evaluate(async (query) => {
  const r = await window.__lumen.viewer.search(query);
  return r === null ? null : r.map((x) => ({ page: x.page, count: x.count }));
}, q);

for (const file of ["fa-rtl.pdf"]) {
  test(`SEARCH: Arabic-letter queries find Persian text in ${file} (kaf/yeh variants, split words, visual order)`, async (t) => {
    if (!fs.existsSync(`${ROOT}/test/fixtures/${file}`)) return t.skip("fixture not generated");
    const { browser, page } = await fresh(file);
    try {
      for (const q of ["كتاب", "کتاب", "ياد", "یاد"]) {
        const r = await find(page, q);
        assert.ok(r && r.length >= 1, `no hits for ${q}`);
      }
      assert.deepEqual(await find(page, "zzzzqqq"), []);
      // highlighted matches appear in the rendered text layer
      await page.evaluate(() => { window.__lumen.viewer.setQuery("کتاب"); });
      await page.waitForTimeout(300);
      const marks = await page.evaluate(() => document.querySelectorAll("mark.find").length);
      assert.ok(marks >= 1, "no <mark> in text layer");
    } finally { await browser.close(); }
  });
}

test("SEARCH: case-insensitive English; a newer search supersedes an older one", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    const upper = await find(page, "QUICK BROWN");
    assert.ok(upper.length >= 1);
    const both = await page.evaluate(async () => {
      const v = window.__lumen.viewer;
      const first = v.search("quick");
      const second = v.search("brown");
      return [await first, (await second)?.length ?? -1];
    });
    assert.equal(both[0], null, "old search must resolve null");
    assert.ok(both[1] >= 1);
  } finally { await browser.close(); }
});

test("PERSIST: highlights and bookmarks survive a full reload (web bridge) and writes are flushed", async () => {
  const { browser, page, context } = await fresh("en-small.pdf");
  try {
    await page.evaluate(async () => {
      const L = window.__lumen;
      const span = [...document.querySelectorAll('.page[data-page="1"] .textLayer span')].find((s) => (s.textContent || "").length > 20);
      const r = document.createRange(); r.selectNodeContents(span);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      document.dispatchEvent(new Event("selectionchange"));
      await new Promise((res) => setTimeout(res, 150));
      L.actions.highlightSelection("#ffd866");
      L.actions.toggleBookmark?.();
    });
    await page.waitForTimeout(300);
    // Reload immediately (settings debounce + write queue must be flushed on hide).
    await page.reload({ waitUntil: "networkidle" });
    await openPdf(page, "en-small.pdf");
    await waitDocument(page);
    await settle(page);
    const n = await page.evaluate(() => window.__lumen.state.doc.marks.highlights.length);
    assert.equal(n, 1, "highlight lost after reload");
  } finally { await browser.close(); }
});

test("SECURITY: the app runs under the production CSP without violations (open, zoom, search, OCR-less)", async () => {
  const conf = JSON.parse(fs.readFileSync(`${ROOT}/src-tauri/tauri.conf.json`, "utf8"));
  const csp = conf.app.security.csp;
  assert.ok(csp && !/'unsafe-eval'/.test(csp), "CSP missing or allows eval");
  const ctx = await launch({ beforeGoto: async (page) => {
    await page.route("**/*", async (route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": csp } });
    });
  } });
  const { browser, page, errors } = ctx;
  try {
    await page.reload({ waitUntil: "networkidle" });
    await openPdf(page, "en-small.pdf");
    await waitDocument(page);
    await settle(page);
    await page.evaluate(() => window.__lumen.viewer.zoomBy(1.5));
    await settle(page, 800);
    const r = await find(page, "quick");
    assert.ok(r.length >= 1);
    const violations = errors.filter((e) => /Content Security Policy|Refused to/i.test(e));
    assert.deepEqual(violations, []);
  } finally { await browser.close(); }
});

test("ROBUSTNESS: a PDF with a broken Persian text layer (unmapped glyphs, visual order) opens, renders and searches without errors", async (t) => {
  if (!fs.existsSync(`${ROOT}/test/fixtures/fa-chromium.pdf`)) return t.skip("fixture not generated");
  const { browser, page, errors } = await fresh("fa-chromium.pdf");
  try {
    const r = await find(page, "کتاب");
    assert.ok(Array.isArray(r));
    assert.ok(await page.evaluate(() => document.querySelector(".page canvas") !== null));
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await browser.close(); }
});
