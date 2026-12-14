// Captures the README images from the real UI bundle (docs/shots/vite.config.ts on :5199)
// at 2x, light and dark, plus frames of the verdict animation for docs/img/ui/verdict.gif.
//   PLAYWRIGHT=/path/to/node_modules/playwright CHROME=/path/to/chrome node docs/shots/capture.mjs
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const OUT = new URL("../img/ui/", import.meta.url).pathname;
const FRAMES = new URL("./frames/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5199/";
const PAD = "body{padding:20px 22px!important}";

const browser = await chromium.launch({ executablePath: process.env.CHROME });
async function open(fixture, theme, width, { motion = false, height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: motion ? "no-preference" : "reduce" });
  const p = await ctx.newPage();
  await p.goto(`${BASE}?f=${fixture}&theme=${theme}`);
  await p.addStyleTag({ content: PAD });
  await p.waitForLoadState("networkidle");
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(motion ? 0 : 500);
  return p;
}
/** From the top of the page to the bottom of the first drawing sheet (or of `until`). */
async function clipTo(p, selector) {
  const b = await p.locator(selector).first().boundingBox();
  const w = await p.evaluate(() => document.documentElement.clientWidth);
  return { x: 0, y: 0, width: w, height: Math.ceil(b.y + b.height + 20) };
}

const PANELS = ["panel-block", "panel-together", "panel-needs-moc", "panel-pass", "panel-clock", "panel-vendor"];
for (const theme of ["light", "dark"]) {
  for (const f of PANELS) {
    const p = await open(f, theme, 560);
    await p.screenshot({ path: `${OUT}${f}-${theme}.png`, clip: await clipTo(p, "section.sheet") });
    if (f === "panel-block") await p.screenshot({ path: `${OUT}${f}-full-${theme}.png`, fullPage: true });
    await p.close();
  }
  {
    const p = await open("explorer", theme, 1180, { height: 1000 });
    await p.getByRole("button", { name: /Show details/ }).first().click();
    await p.waitForTimeout(600);
    const row = await p.locator("section.sheet").first().boundingBox();
    const w = await p.evaluate(() => document.documentElement.clientWidth);
    await p.screenshot({ path: `${OUT}explorer-open-${theme}.png`, clip: { x: 0, y: 0, width: w, height: Math.ceil(row.y + row.height + 24) } });
    await p.close();
  }
  {
    const p = await open("register", theme, 1000, { height: 1000 });
    const text = JSON.parse(readFileSync(new URL("./fixtures.json", import.meta.url), "utf8")).register.answers.csv;
    await p.getByLabel(/Register as CSV/).fill(text);
    await p.getByRole("button", { name: /^Check$/ }).click();
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${OUT}register-${theme}.png`, fullPage: true });
    await p.close();
  }
}

// The verdict landing on MOC-23, frame by frame: every CSS animation paused and seeked.
for (const theme of ["light", "dark"]) {
  rmSync(FRAMES, { recursive: true, force: true });
  mkdirSync(FRAMES, { recursive: true });
  const p = await open("panel-block", theme, 560, { motion: true });
  await p.waitForSelector("section.sheet");
  const clip = await clipTo(p, "section.sheet");
  const FPS = 20;
  const END = 3000;
  const HOLD = 50; // frames of the final state
  let i = 0;
  for (let t = 0; t <= END; t += 1000 / FPS) {
    await p.evaluate((ms) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = ms; }), t);
    await p.screenshot({ path: `${FRAMES}${String(i++).padStart(4, "0")}.png`, clip });
  }
  for (let k = 0; k < HOLD; k++) await p.screenshot({ path: `${FRAMES}${String(i++).padStart(4, "0")}.png`, clip });
  await p.close();
  const gif = `${OUT}verdict-${theme}.gif`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", `${FRAMES}%04d.png`, "-vf",
    "scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
    "-loop", "0", gif]);
}
rmSync(FRAMES, { recursive: true, force: true });
await browser.close();
console.log("written to", OUT);
