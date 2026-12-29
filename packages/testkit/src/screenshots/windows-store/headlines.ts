// The same pictures again under a short headline, in the style of the phone's store pictures.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { Browser } from "@playwright/test";

export const HEADLINES = {
  "01-chats": "All your bots in one list",
  "02-group": "Bots that work together",
  "03-table": "Tables open beside the chat",
  "04-approval": "You approve or decline",
  "05-apps": "Connect the apps you use",
  "06-mercury": "Ask from any screen",
} as const;

const fontPackage = createRequire(
  new URL("../../../../../apps/web/package.json", import.meta.url),
).resolve("@fontsource/cormorant-garamond");

export async function writeHeadlines(input: {
  browser: Browser;
  plain: string;
  out: string;
  size: { width: number; height: number };
}) {
  const font = await readFile(
    path.join(path.dirname(fontPackage), "files", "cormorant-garamond-latin-700-normal.woff2"),
  );
  const page = await input.browser.newPage({ viewport: input.size });
  for (const [name, headline] of Object.entries(HEADLINES)) {
    const shot = await readFile(path.join(input.plain, `${name}.png`));
    await page.setContent(`<!doctype html><style>
@font-face { font-family: brand; src: url(data:font/woff2;base64,${font.toString("base64")}); }
body { margin: 0; width: 100vw; height: 100vh; overflow: hidden; background: #EFEBE3;
  display: flex; flex-direction: column; align-items: center; }
h1 { margin: 0; height: 18vh; display: flex; align-items: center;
  font: 700 9vh/1 brand; color: #A8233D; }
img { height: 78vh; border-radius: 1.6vh; border: 0.5vh solid #1B1A18; }
</style><h1>${headline}</h1><img src="data:image/png;base64,${shot.toString("base64")}">`);
    await page.evaluate(() => document.fonts.ready);
    await writeFile(path.join(input.out, `${name}.png`), await page.screenshot());
  }
  await page.close();
}
