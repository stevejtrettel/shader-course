/**
 * The still-capture harness: mounts each shader in a real browser exactly
 * as the site would, drives its clock, and photographs the canvas. The
 * print edition is made of these stills — a shader is this book's only
 * kind of figure, and a shader on paper is a picture of one moment of it.
 *
 * How time is controlled. The sandbox library reads the clock through
 * `performance.now()` and the requestAnimationFrame timestamp, and nowhere
 * else, so the page gets a virtual clock: frames still happen for real (the
 * GPU draws each one), but the time they report is ours. Setting the clock
 * to 2.5 s and waiting two frames yields the frame the shader would show at
 * iTime = 2.5; advancing it 1/60 s per frame for N frames runs a simulation
 * exactly N steps, whatever the machine's real speed.
 *
 * What is captured is decided by an optional `print.json` beside the
 * shader's image.glsl:
 *
 *   { "time": 8 }                    one still, at iTime = 8 (default 2.5)
 *   { "frames": [60, 240, 480] }     a sequence: one still after each count
 *                                    (the default for multi-pass shaders,
 *                                    whose picture is a state, not a time)
 *   { "mouse": [0.6, 0.55] }         hold the mouse pressed there, in
 *                                    [0,1]² from the bottom-left corner
 *   { "press": 4 }                   ... but release it after that many
 *                                    frames (a tap that starts a wave)
 *   { "drag": [[0.2,0.5],[0.8,0.5]] } drag along a polyline over the run
 *                                    (for painting demos)
 *   { "size": [1200, 900] }          canvas pixels (the default)
 *
 * Rendering is on the GPU: the browser runs headed, because Chromium's
 * headless mode rasterises WebGL in software, which turns a raymarcher's
 * frame from a third of a second into twenty-five. A window appears while
 * the build captures; it closes itself. Pages are taken one at a time,
 * since a background tab's frames are throttled and would stall the run.
 *
 * Cache: .cache/stills/<id>/ keyed on every file in the shader directory
 * (print.json included), the canvas size and HARNESS_VERSION. A failed
 * capture leaves no entry. Failures are reported, not thrown: one broken
 * shader must not hold up a 180-shader book — the emitter prints a marked
 * placeholder in its place and the build ends with the list.
 */

import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, renameSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const HARNESS_VERSION = 1;
const MOUNT_TIMEOUT = 30000;
const DEFAULTS = { time: 2.5, frames: [60, 240, 480], size: [1200, 900] };
/** A PNG larger than this is re-encoded as JPEG: shader art is often noise-like, and 180 lossless stills would make a very heavy PDF. */
const PNG_BUDGET = 350 * 1024;

/** A shader's print spec: print.json over the defaults, sequences for multi-pass shaders. */
export function printSpec(dir) {
  const file = path.join(dir, "print.json");
  const own = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const configFile = path.join(dir, "config.json");
  const config = existsSync(configFile) ? JSON.parse(readFileSync(configFile, "utf8")) : {};
  const buffered = ["BufferA", "BufferB", "BufferC", "BufferD"].some((k) => k in config);
  const spec = { size: own.size ?? DEFAULTS.size, mouse: own.mouse ?? null, drag: own.drag ?? null, press: own.press ?? null };
  if (own.frames) spec.frames = own.frames;
  else if (own.time !== undefined || !buffered) spec.time = own.time ?? DEFAULTS.time;
  else spec.frames = DEFAULTS.frames;
  return spec;
}

/**
 * jobs: [{id, dir}] — id is filesystem-safe and unique across the book, dir
 * the shader's directory on disk.
 * → Map id → {stills: [absolute file paths], error?: string}
 */
export async function captureStills(root, jobs) {
  const out = new Map();
  const misses = [];
  for (const job of jobs) {
    const cached = readCache(root, job);
    if (cached) out.set(job.id, cached);
    else misses.push(job);
  }
  if (misses.length === 0) return out;

  console.log(`capturing ${misses.length} shader still${misses.length === 1 ? "" : "s"} (${out.size} cached)...`);
  const { chromium } = await import("playwright");
  const server = await serve(root, new Map(misses.map((j) => [j.id, j.dir])));
  const browser = await chromium.launch({
    headless: false,
    args: ["--disable-gpu-vsync", "--disable-frame-rate-limit", "--window-size=1300,1000"],
  });
  const context = await browser.newContext({ viewport: { width: 1300, height: 1000 }, deviceScaleFactor: 1 });
  await context.addInitScript(`
    window.__clock = 0;
    performance.now = () => window.__clock;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf(() => cb(window.__clock));
  `);

  try {
    for (const job of misses) {
      const t0 = performance.now();
      try {
        out.set(job.id, await captureOne(root, context, server.port, job));
        console.log(`  ${job.id} (${(performance.now() - t0).toFixed(0)}ms)`);
      } catch (e) {
        out.set(job.id, { stills: [], error: e.message });
        console.log(`  ✗ ${job.id}: ${e.message.split("\n")[0]}`);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return out;
}

async function captureOne(root, context, port, job) {
  const spec = printSpec(job.dir);
  const [width, height] = spec.size;
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/404/.test(m.text())) errors.push(m.text());
  });

  try {
    await page.goto(`http://localhost:${port}/__harness?w=${width}&h=${height}`);
    await page.evaluate(async ({ src, timeout }) => {
      await customElements.whenDefined("shader-sandbox");
      const el = document.createElement("shader-sandbox");
      el.setAttribute("src", src);
      el.setAttribute("controls", "false");
      el.setAttribute("layout", "default");
      el.setAttribute("lazy", "false");
      el.setAttribute("theme", "light");
      el.style.cssText = "width:100%;height:100%;display:block";
      document.getElementById("stage").appendChild(el);
      const t0 = Date.now();
      while (!el._handle) {
        if (Date.now() - t0 > timeout) throw new Error("shader never mounted");
        if (window.__mountError) throw new Error(window.__mountError);
        await new Promise((r) => setTimeout(r, 25));
      }
    }, { src: `http://localhost:${port}/s/${job.id}/`, timeout: MOUNT_TIMEOUT });
    const failed = errors.find((e) => /failed to load shader/.test(e));
    if (failed) throw new Error(failed.replace(/^<shader-sandbox>: failed to load shader\s*/, "").split("\n")[0]);

    const canvas = page.locator("#stage canvas");
    await canvas.waitFor({ timeout: MOUNT_TIMEOUT });
    const box = await canvas.boundingBox();
    const at = ([u, v]) => ({ x: box.x + u * box.width, y: box.y + (1 - v) * box.height });

    // One frame of the virtual clock: set it, then let the sandbox draw twice.
    const frame = (ms) =>
      page.evaluate(
        (ms) => new Promise((r) => { window.__clock = ms; requestAnimationFrame(() => requestAnimationFrame(r)); }),
        ms
      );
    const shoot = async () => {
      const data = await page.evaluate((budget) => {
        const c = document.querySelector("#stage canvas");
        const png = c.toDataURL("image/png");
        return png.length * 0.75 <= budget ? png : c.toDataURL("image/jpeg", 0.92);
      }, PNG_BUDGET);
      const [, mime, b64] = data.match(/^data:image\/(png|jpeg);base64,(.*)$/s);
      return { ext: mime === "png" ? "png" : "jpg", buf: Buffer.from(b64, "base64") };
    };

    if (spec.mouse) {
      const p = at(spec.mouse);
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
    }

    const shots = [];
    if (spec.frames) {
      const last = spec.frames.at(-1);
      const drag = spec.drag;
      if (drag) {
        const p = at(drag[0]);
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
      }
      let f = 0;
      for (const target of spec.frames) {
        while (f < target) {
          f += 1;
          if (drag) {
            const p = at(along(drag, f / last));
            await page.mouse.move(p.x, p.y);
          }
          if (spec.press && f === spec.press) await page.mouse.up();
          await frame((f * 1000) / 60);
        }
        shots.push(await shoot());
      }
    } else {
      await frame(spec.time * 1000);
      await frame(spec.time * 1000 + 1000 / 60);
      shots.push(await shoot());
    }
    await page.mouse.up();

    const pageErrors = errors.filter((e) => !/failed to load shader/.test(e));
    if (pageErrors.length) throw new Error(pageErrors[0].split("\n")[0]);

    // Write to a temp dir and rename, so a failure leaves no cache entry.
    const tmp = path.join(root, ".cache", "stills", `${job.id}.tmp`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    const files = shots.map((s, i) => {
      const name = `still-${i + 1}.${s.ext}`;
      writeFileSync(path.join(tmp, name), s.buf);
      return name;
    });
    writeFileSync(path.join(tmp, "meta.json"), JSON.stringify({ key: cacheKey(job), files }, null, 2));
    const dir = path.join(root, ".cache", "stills", job.id);
    rmSync(dir, { recursive: true, force: true });
    renameSync(tmp, dir);
    return { stills: files.map((f) => path.join(dir, f)) };
  } finally {
    await page.close();
  }
}

/** Point a fraction t ∈ [0,1] of the way along a polyline. */
function along(points, t) {
  if (points.length === 1) return points[0];
  const segs = points.length - 1;
  const s = Math.min(segs - 1e-9, Math.max(0, t) * segs);
  const i = Math.floor(s);
  const k = s - i;
  return [points[i][0] + (points[i + 1][0] - points[i][0]) * k, points[i][1] + (points[i + 1][1] - points[i][1]) * k];
}

// --- cache -----------------------------------------------------------------

function cacheKey(job) {
  const h = createHash("sha256");
  h.update(`v${HARNESS_VERSION}\n`);
  const walk = (dir, rel = "") => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full, `${rel}${name}/`);
      else h.update(`${rel}${name}\0`).update(readFileSync(full)).update("\0");
    }
  };
  walk(job.dir);
  return h.digest("hex").slice(0, 20);
}

function readCache(root, job) {
  const dir = path.join(root, ".cache", "stills", job.id);
  const metaFile = path.join(dir, "meta.json");
  if (!existsSync(metaFile)) return null;
  try {
    const meta = JSON.parse(readFileSync(metaFile, "utf8"));
    if (meta.key !== cacheKey(job)) return null;
    if (!meta.files.every((f) => existsSync(path.join(dir, f)))) return null;
    return { stills: meta.files.map((f) => path.join(dir, f)) };
  } catch {
    return null;
  }
}

// --- the harness's own server ----------------------------------------------
// Serves the vendored sandbox bundle from site/assets and each shader
// directory under /s/<id>/, straight from the repo: capture does not depend
// on a site build.

const harnessPage = (w, h) => `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; background: #fff; }
  #stage { width: ${w}px; height: ${h}px; }
  shader-sandbox, shader-sandbox * { border-radius: 0 !important; transition: none !important; }
</style>
<script type="module" src="/assets/shader-sandbox.js"></script>
</head>
<body><div id="stage"></div></body>
</html>`;

const TYPES = {
  ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".glsl": "text/plain",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".woff2": "font/woff2",
};

function serve(root, dirs) {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://x");
      const p = decodeURIComponent(url.pathname);
      if (p === "/__harness") {
        res.writeHead(200, { "Content-Type": "text/html" });
        return res.end(harnessPage(Number(url.searchParams.get("w")), Number(url.searchParams.get("h"))));
      }
      let file = null;
      if (p.startsWith("/assets/")) file = path.join(root, "site", p.slice(1));
      else if (p.startsWith("/s/")) {
        const [, , id, ...rest] = p.split("/");
        const dir = dirs.get(id);
        if (dir && !rest.includes("..")) file = path.join(dir, ...rest);
      }
      if (!file || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    });
    server.listen(0, () =>
      resolve({
        port: server.address().port,
        close: () => { server.closeAllConnections?.(); server.close(); },
      })
    );
  });
}
