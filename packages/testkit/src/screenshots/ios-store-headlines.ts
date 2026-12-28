// Turns the plain store pictures into the upload sets: the same pictures without transparency,
// and each one again under a short headline. Run: tsx ios-store-headlines.ts <shots> <out>
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "@playwright/test";
import { PNG } from "pngjs";

/** The size App Store Connect takes for the 6.9 inch iPhone. */
const WIDTH = 1320;
const HEIGHT = 2868;

const HEADLINES: Record<string, string> = {
  "01-chats": "All your bots in one list",
  "02-task": "Ask a bot, get it done",
  "03-group": "Bots that work together",
  "04-approval": "Approve or decline with a tap",
  "05-table": "Tables you can read anywhere",
  "06-new-bot": "Make a bot with a name and a job",
};

const [shots, out] = process.argv.slice(2);
if (!shots || !out) throw new Error("Usage: ios-store-headlines.ts <shots folder> <out folder>");

/** App Store Connect refuses a picture with an alpha channel. */
const opaque = (png: Buffer) => PNG.sync.write(PNG.sync.read(png), { colorType: 2 });

const fontPackage = createRequire(
  new URL("../../../../apps/web/package.json", import.meta.url),
).resolve("@fontsource/cormorant-garamond");
const font = await readFile(
  path.join(path.dirname(fontPackage), "files", "cormorant-garamond-latin-700-normal.woff2"),
);

await mkdir(path.join(out, "plain"), { recursive: true });
await mkdir(path.join(out, "headline"), { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  for (const [name, headline] of Object.entries(HEADLINES)) {
    const shot = await readFile(path.join(shots, `${name}.png`));
    const { width, height } = PNG.sync.read(shot);
    if (width !== WIDTH || height !== HEIGHT) {
      throw new Error(`${name} is ${width}x${height}, not ${WIDTH}x${HEIGHT}`);
    }
    await writeFile(path.join(out, "plain", `${name}.png`), opaque(shot));
    await page.setContent(`<!doctype html><style>
@font-face { font-family: brand; src: url(data:font/woff2;base64,${font.toString("base64")}); }
body { margin: 0; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: #EFEBE3;
  display: flex; flex-direction: column; align-items: center; }
h1 { margin: 0; height: 520px; padding: 0 90px; display: flex; align-items: center;
  font: 700 128px/1.05 brand; color: #A8233D; text-align: center; text-wrap: balance; }
img { width: 1060px; border-radius: 120px; border: 14px solid #1B1A18; }
</style><h1>${headline}</h1><img src="data:image/png;base64,${shot.toString("base64")}">`);
    await page.evaluate(() => document.fonts.ready);
    await writeFile(path.join(out, "headline", `${name}.png`), opaque(await page.screenshot()));
  }
} finally {
  await browser.close();
}
