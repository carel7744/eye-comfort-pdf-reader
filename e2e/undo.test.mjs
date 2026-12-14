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

const strokeCount = (page) => page.evaluate(() => window.__lumen.state.doc.marks.strokes.length);

async function drawLine(page, yFrac, x0 = 0.2, x1 = 0.7) {
  const box = await page.evaluate(() => {
    const r = document.querySelector('.page[data-page="1"] .page__ink').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const y = box.y + box.h * yFrac;
  await page.mouse.move(box.x + box.w * x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.w * (x0 + ((x1 - x0) * i) / 12), y + (i % 2) * 2);
  await page.mouse.up();
}

test("UNDO: a pen stroke can be undone and redone with the keyboard and the buttons", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    await page.evaluate(() => window.__lumen.actions.setTool("pen"));
    await page.waitForSelector('.page[data-page="1"] .page__ink');
    await drawLine(page, 0.3);
    await drawLine(page, 0.5);
    assert.equal(await strokeCount(page), 2);

    await page.keyboard.press("Control+KeyZ");
    assert.equal(await strokeCount(page), 1, "Ctrl+Z removes the last stroke");
    await page.keyboard.press("Control+KeyZ");
    assert.equal(await strokeCount(page), 0);
    await page.keyboard.press("Control+KeyZ"); // nothing left: must not throw or go negative
    assert.equal(await strokeCount(page), 0);

    await page.keyboard.press("Control+Shift+KeyZ");
    assert.equal(await strokeCount(page), 1, "Ctrl+Shift+Z redoes");
    await page.keyboard.press("Control+KeyY");
    assert.equal(await strokeCount(page), 2, "Ctrl+Y redoes");

    // toolbar buttons
    await page.click("#tool-options button[aria-label^='Undo']");
    assert.equal(await strokeCount(page), 1, "undo button");
    await page.click("#tool-options button[aria-label^='Redo']");
    assert.equal(await strokeCount(page), 2, "redo button");

    // a new stroke after an undo drops the redo branch
    await page.keyboard.press("Control+KeyZ");
    await drawLine(page, 0.7);
    await page.keyboard.press("Control+Shift+KeyZ");
    assert.equal(await strokeCount(page), 2, "redo is empty after a new action");
  } finally { await browser.close(); }
});

test("UNDO: erasing several strokes in one drag is one undo step; clear page ink is undoable", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    await page.evaluate(() => window.__lumen.actions.setTool("pen"));
    await page.waitForSelector('.page[data-page="1"] .page__ink');
    await drawLine(page, 0.3);
    await drawLine(page, 0.4);
    await drawLine(page, 0.5);
    assert.equal(await strokeCount(page), 3);

    await page.evaluate(() => window.__lumen.actions.setTool("eraser"));
    const box = await page.evaluate(() => {
      const r = document.querySelector('.page[data-page="1"] .page__ink').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    await page.mouse.move(box.x + box.w * 0.45, box.y + box.h * 0.2);
    await page.mouse.down();
    for (let i = 0; i <= 45; i++) await page.mouse.move(box.x + box.w * 0.45, box.y + box.h * (0.15 + i * 0.01));
    await page.mouse.up();
    assert.equal(await strokeCount(page), 0, "the eraser removed all three");

    await page.keyboard.press("Control+KeyZ");
    assert.equal(await strokeCount(page), 3, "one undo brings all three strokes back");
    await page.keyboard.press("Control+Shift+KeyZ");
    assert.equal(await strokeCount(page), 0);
    await page.keyboard.press("Control+KeyZ");
    assert.equal(await strokeCount(page), 3);

    await page.evaluate(() => window.__lumen.actions.clearInk());
    assert.equal(await strokeCount(page), 0);
    await page.keyboard.press("Control+KeyZ");
    assert.equal(await strokeCount(page), 3, "clear page ink is undoable");
  } finally { await browser.close(); }
});

test("UNDO: highlights and notes are undoable, and Ctrl+Z inside a text field is left to the browser", async () => {
  const { browser, page } = await fresh("en-small.pdf");
  try {
    const count = (k) => page.evaluate((key) => window.__lumen.state.doc.marks[key].length, k);
    await page.evaluate(() => window.__lumen.actions.newNote(1));
    assert.equal(await count("notes"), 1);
    // focus is in the note's textarea (typing): the app must not swallow Ctrl+Z
    await page.waitForSelector("#panel-body textarea");
    await page.focus("#panel-body textarea");
    await page.keyboard.type("hello");
    await page.keyboard.press("Control+KeyZ");
    assert.equal(await count("notes"), 1, "Ctrl+Z in a text field only edits the text");
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Control+KeyZ");
    assert.equal(await count("notes"), 0, "outside text fields it undoes the note");
    await page.keyboard.press("Control+Shift+KeyZ");
    assert.equal(await count("notes"), 1);

    // deleting a note is undoable
    const id = await page.evaluate(() => window.__lumen.state.doc.marks.notes[0].id);
    await page.evaluate((i) => window.__lumen.actions.deleteNote(i), id);
    assert.equal(await count("notes"), 0);
    await page.keyboard.press("Control+KeyZ");
    assert.equal(await count("notes"), 1);
  } finally { await browser.close(); }
});

test("SHARP: page canvases map 1:1 onto device pixels at common Windows display scales", async () => {
  for (const dpr of [1, 1.25, 1.5, 2]) {
    const { browser, page } = await fresh("en-small.pdf", { dpr });
    try {
      const m = await page.evaluate(() => {
        const c = document.querySelector(".page canvas");
        return { w: c.width, h: c.height, cssW: parseFloat(c.style.width), cssH: parseFloat(c.style.height), ratio: window.devicePixelRatio };
      });
      assert.equal(m.ratio, dpr);
      assert.ok(Math.abs(m.w - m.cssW * dpr) < 0.02, `dpr ${dpr}: canvas ${m.w}px shown at ${m.cssW}px css`);
      assert.ok(Math.abs(m.h - m.cssH * dpr) < 0.02, `dpr ${dpr}: canvas height ${m.h}px shown at ${m.cssH}px css`);
    } finally { await browser.close(); }
  }
});