// Copy PDF.js CMaps + standard fonts into public/ so they are served
// offline with the app (needed for correct rendering of many non-Latin,
// including Persian, PDFs). Runs automatically via predev/prebuild.
import { cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const dir of ["cmaps", "standard_fonts"]) {
  const dest = join(root, "public", "pdfjs", dir);
  mkdirSync(dest, { recursive: true });
  cpSync(join(root, "node_modules", "pdfjs-dist", dir), dest, { recursive: true });
}
console.log("pdfjs assets copied to public/pdfjs/");
