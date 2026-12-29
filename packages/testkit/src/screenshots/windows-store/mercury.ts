// Mercury's box floats over whatever is on the screen, so its picture is the box's own page laid
// over a made-up desktop that borrows no one's artwork.
import type { Browser } from "@playwright/test";

/** The width the desktop app gives the box's window, and the room it may grow into. */
const BOX = { width: 440, height: 560 };
const BOTTOM_GAP = 24;

const REQUEST = "Add sunscreen to the packing list";

/**
 * The parts of the desktop bridge the box calls. A string, so nothing the script's own build adds
 * to a function has to exist in the page.
 */
const BRIDGE = `window.laresDesktop = {
  platform: "win32",
  nativeWindowFrame: true,
  askScreen: {
    take: async () => null,
    computer: async () => null,
    held: async () => false,
    onShow: () => () => {},
    onRelease: () => () => {},
    onControl: () => () => {},
    working: async () => {},
    timing: async () => {},
    close: async () => {},
    openChat: async () => {},
    openSettings: async () => {},
    resize: async (height) => { window.boxHeight = height; },
  },
};`;

export async function shootMercury(input: {
  browser: Browser;
  webUrl: string;
  session: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>;
  viewport: { width: number; height: number };
  scale: number;
  file: string;
}) {
  const context = await input.browser.newContext({
    viewport: BOX,
    deviceScaleFactor: input.scale,
    colorScheme: "light",
    locale: "en-US",
    storageState: input.session,
  });
  try {
    await context.addInitScript(BRIDGE);
    const page = await context.newPage();
    await page.goto(`${input.webUrl}/app/ask-screen`);
    const field = page.getByRole("textbox", { name: "What to do" });
    // The box listens as it opens; typing takes over, as it does for a person.
    await page.waitForTimeout(2_000);
    await field.fill(REQUEST);
    await page.waitForTimeout(1_000);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    // A box that sizes its own window says how tall it is; an older one keeps a fixed window.
    const height = await page.evaluate(() => (window as { boxHeight?: number }).boxHeight ?? 260);
    await page.setViewportSize({ width: BOX.width, height });
    await page.mouse.move(0, 0);
    const box = await page.screenshot({ omitBackground: true });

    await page.setViewportSize(input.viewport);
    await page.setContent(desktop(box.toString("base64"), height));
    await page.screenshot({ path: input.file });
  } finally {
    await context.close();
  }
}

const desktop = (box: string, height: number) => `<!doctype html><style>
body { margin: 0; width: 100vw; height: 100vh; overflow: hidden; font-family: system-ui, sans-serif;
  background: linear-gradient(160deg, #cdd8d2, #9fb3b4); color: #24211e; }
section { position: absolute; background: #fbfaf7; border-radius: 10px;
  box-shadow: 0 12px 34px rgb(0 0 0 / 0.16); overflow: hidden; }
header { padding: 11px 18px; border-bottom: 1px solid #e6e2da; font-size: 13px; color: #6b665f; }
h2 { margin: 0 0 14px; font-size: 24px; }
div { padding: 20px 26px; font-size: 17px; line-height: 2; }
ul { margin: 0; padding-left: 20px; }
img { position: absolute; bottom: ${BOTTOM_GAP}px; left: ${(1280 - BOX.width) / 2}px;
  width: ${BOX.width}px; height: ${height}px; }
</style>
<section style="left:96px;top:56px;width:560px;height:506px"><header>Packing list</header>
<div><h2>Lake cabin</h2><ul><li>Sleeping bags</li><li>Swimming things</li><li>Rain jackets</li>
<li>Walking shoes</li><li>Torch and spare batteries</li><li>Dog lead and bowl</li>
<li>Pancake mix</li><li>Board games</li></ul></div></section>
<section style="left:700px;top:120px;width:484px;height:344px"><header>Saturday</header>
<div><h2>North shore walk</h2>10:00 Set off from the cabin<br>12:30 Picnic at the jetty<br>
14:00 Boat hire<br>18:00 Dinner outside</div></section>
<img src="data:image/png;base64,${box}" alt="">`;
