/**
 * A review tool for the print stills: lays every captured still out on
 * contact sheets (five across, four down, each labelled with its id) and
 * writes them as PNGs to .cache/contact/, so a whole book's worth of
 * captures can be checked by eye in a few pages. A still that came out
 * black, degenerate, or at a bad moment gets a print.json beside its shader
 * (see tools/capture.mjs) and a rebuild.
 *
 *   node tools/contact-sheet.mjs            after a `npm run pdf`
 */

import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const STILLS = path.join(ROOT, ".cache", "stills");
const OUT = path.join(ROOT, ".cache", "contact");
const PER_SHEET = 20;

const entries = [];
for (const id of readdirSync(STILLS).sort()) {
  const meta = path.join(STILLS, id, "meta.json");
  if (!existsSync(meta)) continue;
  const { files } = JSON.parse(readFileSync(meta, "utf8"));
  // Inlined: a page made with setContent may not load file:// images.
  const dataUri = (f) => {
    const mime = f.endsWith(".png") ? "image/png" : "image/jpeg";
    return `data:${mime};base64,${readFileSync(path.join(STILLS, id, f)).toString("base64")}`;
  };
  entries.push({ id, files: files.map(dataUri) });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const { chromium } = await import("playwright");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1200 }, deviceScaleFactor: 1 });

const sheets = [];
for (let i = 0; i < entries.length; i += PER_SHEET) sheets.push(entries.slice(i, i + PER_SHEET));
for (const [n, sheet] of sheets.entries()) {
  const cells = sheet
    .map(
      (e) => `<figure><div class="row">${e.files.map((f) => `<img src="${f}">`).join("")}</div><figcaption>${e.id}</figcaption></figure>`
    )
    .join("");
  const html = `<!doctype html><style>
    body{margin:0;background:#fff;font:12px/1.3 -apple-system,sans-serif;color:#333}
    main{display:grid;grid-template-columns:repeat(5,1fr);gap:10px;padding:10px}
    figure{margin:0}.row{display:flex;gap:2px;background:#eee}img{flex:1;min-width:0;height:200px;object-fit:contain}
    figcaption{margin-top:3px;font-size:10px;word-break:break-all}
  </style><main>${cells}</main>`;
  await page.setContent(html);
  await page.waitForLoadState("networkidle");
  const file = path.join(OUT, `sheet-${String(n + 1).padStart(2, "0")}.png`);
  await page.screenshot({ path: file, fullPage: true });
  console.log(`${path.relative(ROOT, file)}: ${sheet.map((e) => e.id).join(", ")}`);
}
writeFileSync(path.join(OUT, "index.json"), JSON.stringify(sheets.map((s) => s.map((e) => e.id)), null, 2));
await browser.close();
