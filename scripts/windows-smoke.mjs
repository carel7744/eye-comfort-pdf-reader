// Real-Windows smoke test, run by CI after the installer is built.
//
//   silent NSIS install -> launch with a PDF argument (WebView2 remote debugging)
//   -> the PDF must render -> database + backup must exist -> kill the app
//   -> relaunch -> the document must be in the library (persistence across
//   restarts) -> silent uninstall.
//
// It drives the *real* WebView2 window through the Chrome DevTools protocol.
// Everything it asserts is printed; a failure exits non-zero.
import { chromium } from "playwright";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const installerDir = process.argv[2];
const outDir = process.argv[3] || "smoke-out";
if (!installerDir) throw new Error("usage: node windows-smoke.mjs <dir-with-NSIS-installer> [out-dir]");
fs.mkdirSync(outDir, { recursive: true });

const log = (...a) => console.log("[smoke]", ...a);
const fail = (msg) => { console.error("[smoke] FAIL:", msg); process.exitCode = 1; throw new Error(msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); log(ok ? "PASS" : "FAIL", name, detail); if (!ok) fail(name); };

function walk(dir, pred, found = []) {
  if (!fs.existsSync(dir)) return found;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, pred, found); else if (pred(p)) found.push(p);
  }
  return found;
}

// A tiny but valid one-page PDF with real text.
function makePdf(file) {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const stream = "BT /F1 24 Tf 72 700 Td (Lumen smoke test page) Tj ET";
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(file, out, "latin1");
}

const installer = walk(installerDir, (p) => p.toLowerCase().endsWith(".exe"))[0];
if (!installer) fail(`no NSIS installer (*.exe) under ${installerDir}`);
log("installer:", installer);

const localApp = process.env.LOCALAPPDATA;
const roaming = process.env.APPDATA;
const dataDir = path.join(roaming, "com.carel.eyecomfortpdfreader");
const pdf = path.join(os.tmpdir(), "smoke.pdf");
makePdf(pdf);

// 1. silent install
const inst = spawnSync(installer, ["/S"], { stdio: "inherit", timeout: 180000 });
check("silent NSIS install exits 0", inst.status === 0, `status=${inst.status}`);
await sleep(3000);
const exes = walk(localApp, (p) => p.toLowerCase().endsWith(".exe") && !/unins|uninstall|setup|crashpad|msedge|edge/i.test(path.basename(p)) && /lumen|eye-comfort|eyecomfort/i.test(p));
log("candidate executables:", exes);
const appExe = exes.find((p) => !/uninstall/i.test(p));
check("installed application executable found", !!appExe, appExe || "");
const installDir = path.dirname(appExe);

function launch(args, port) {
  const child = spawn(appExe, args, {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
    stdio: "ignore", detached: false,
  });
  return child;
}
async function connect(port) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) break;
    } catch { /* not yet */ }
    await sleep(500);
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const deadline2 = Date.now() + 30000;
  while (Date.now() < deadline2) {
    const page = browser.contexts().flatMap((c) => c.pages()).find((p) => !p.url().startsWith("devtools"));
    if (page) return { browser, page };
    await sleep(300);
  }
  throw new Error("no WebView2 page found");
}
const killTree = (child) => spawnSync("taskkill", ["/F", "/T", "/PID", String(child.pid)]);

try {
  // 2. first launch with a PDF argument
  const app1 = launch([pdf], 9333);
  const { browser, page } = await connect(9333);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.waitForSelector("#viewport", { timeout: 30000 });
  check("main window renders the reader shell", true);
  let rendered = false;
  try { await page.waitForSelector(".page canvas", { timeout: 40000 }); rendered = true; } catch { /* reported below */ }
  await page.screenshot({ path: path.join(outDir, "first-launch.png") }).catch(() => {});
  check("PDF passed on the command line opens and renders a page", rendered);
  const csp = await page.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? null);
  log("CSP meta present in page:", csp ? "yes" : "no (header-based)");
  await sleep(2500);
  check("database file created in app data", fs.existsSync(path.join(dataDir, "reader.db")), dataDir);
  const backups = fs.existsSync(path.join(dataDir, "backups")) ? fs.readdirSync(path.join(dataDir, "backups")) : [];
  check("startup backup written", backups.some((f) => /^reader-\d+\.db$/.test(f)), backups.join(","));
  const serious = errors.filter((e) => !/favicon|ResizeObserver/i.test(e));
  check("no console errors on first launch", serious.length === 0, serious.join(" | ").slice(0, 400));
  await browser.close().catch(() => {});
  killTree(app1);
  await sleep(2500);

  // 3. second launch: the document must be remembered
  const app2 = launch([], 9334);
  const second = await connect(9334);
  await second.page.waitForSelector("#recent-strip .item", { timeout: 30000 }).catch(() => {});
  const recent = await second.page.evaluate(() => document.getElementById("recent-strip")?.textContent ?? "");
  await second.page.screenshot({ path: path.join(outDir, "second-launch.png") }).catch(() => {});
  check("document is remembered after restart (library persisted)", /smoke\.pdf/i.test(recent), recent.slice(0, 120));
  await second.browser.close().catch(() => {});
  killTree(app2);
  await sleep(2000);

  // 4. silent uninstall
  const uninstaller = walk(installDir, (p) => /uninstall.*\.exe$/i.test(path.basename(p)))[0];
  check("uninstaller present", !!uninstaller, uninstaller || "");
  const un = spawnSync(uninstaller, ["/S"], { stdio: "inherit", timeout: 120000 });
  check("silent uninstall exits 0", un.status === 0, `status=${un.status}`);
  await sleep(4000);
  check("application executable removed by uninstall", !fs.existsSync(appExe));
} finally {
  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(results, null, 2));
}
log("ALL CHECKS PASSED");
process.exit(0);
