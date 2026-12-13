/**
 * OCR for scanned pages (v0.4) via tesseract.js, lazy-loaded so the main
 * bundle stays lean: the OCR chunk is fetched only when the user runs OCR.
 *
 * Honest constraint: tesseract.js loads its worker, WASM core and the
 * eng+fas language data from a CDN on FIRST use, so the first OCR run
 * needs internet (the UI says so). The library caches language data in
 * IndexedDB afterwards, so later runs can work offline. Bundling ~15 MB
 * of language data into the installer was judged impractical for now;
 * see README/ARCHITECTURE.
 */

export interface OcrProgress {
  status: string;
  progress: number; // 0..1
}

export interface OcrResult {
  text: string;
  confidence: number; // 0..100, tesseract mean confidence
}

/** Render scale for OCR: high enough for tesseract, capped for memory. */
export function ocrScaleFor(pageWidthPt: number, targetWidthPx = 2200): number {
  if (pageWidthPt <= 0) return 2;
  return Math.min(4, Math.max(1.5, targetWidthPx / pageWidthPt));
}

/**
 * Recognise text in a rendered page canvas. `langs` defaults to English +
 * Persian together, which handles mixed FA/EN study pages.
 * Throws on failure (e.g. offline first use) — caller shows a toast.
 */
export async function ocrCanvas(
  canvas: HTMLCanvasElement,
  langs = "eng+fas",
  onProgress?: (p: OcrProgress) => void,
): Promise<OcrResult> {
  const Tesseract = (await import("tesseract.js")).default;
  const worker = await Tesseract.createWorker(langs, undefined, {
    logger: (m: { status: string; progress: number }) => {
      onProgress?.({ status: m.status, progress: m.progress });
    },
  });
  try {
    const { data } = await worker.recognize(canvas);
    return { text: data.text.trim(), confidence: Math.round(data.confidence ?? 0) };
  } finally {
    await worker.terminate().catch(() => { /* already gone */ });
  }
}
