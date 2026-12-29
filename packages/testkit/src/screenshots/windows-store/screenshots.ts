// Takes the Microsoft Store pictures from the web app and its own made-up chats, offline.
// Run: tsx packages/testkit/src/screenshots/windows-store/screenshots.ts <out folder>
// Needs Docker for Postgres, or CI_POSTGRES_URL naming a server it may create a database on.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pollUntil } from "@lares/core";
import type { Browser, Page } from "@playwright/test";
import { chromium } from "@playwright/test";
import { startPostgres } from "../../cli/postgres.js";
import { startIosScreenshotBackend } from "../ios-screenshot-backend.js";
import type { HEADLINES } from "./headlines.js";
import { writeHeadlines } from "./headlines.js";
import { shootMercury } from "./mercury.js";
import { seedWindowsStoreFixture } from "./seed.js";

/** The backend allows this one web origin. */
const WEB_PORT = 5180;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
const EMAIL = "sam@example.com";
const PASSWORD = "windows-store-pictures";
/** A 1920x1080 screen at Windows' usual 150 % scaling. */
const VIEWPORT = { width: 1280, height: 720 };
const SCALE = 1.5;

/** The desktop app's window on Windows: no title bar, the caption buttons over the top right. */
const CAPTION_CSS = `:root { --window-controls: 138px; --window-controls-area: 138px; }
main:has(~ [data-testid="side-panel"][data-open]) { --window-controls: 0px; }`;
const CAPTION_BUTTONS = `<svg width="138" height="36" viewBox="0 0 138 36" fill="none" stroke="#171513">
<path d="M18 18h10"/><rect x="64.5" y="13.5" width="9" height="9"/>
<path d="M110 13l10 10M120 13l-10 10"/></svg>`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const out = process.argv[2];
if (!out) throw new Error("Usage: screenshots.ts <out folder>");
process.env.TZ = "UTC";
// The default of 4 runs out under the app's requests.
process.env.DB_POOL_MAX = "20";

const dataDir = await mkdtemp(path.join(tmpdir(), "lares-windows-store-"));
const postgres = await startPostgres();
const backend = await startIosScreenshotBackend({
  root,
  serverUrl: postgres.getConnectionUri(),
  port: 3191,
  dataDir,
  billing: false,
});
const web = spawn(
  // Vite's own file rather than its shell shim, so stopping it stops the server.
  process.execPath,
  [
    path.join(root, "apps/web/node_modules/vite/bin/vite.js"),
    ...["--host", "127.0.0.1", "--port", String(WEB_PORT), "--strictPort"],
  ],
  {
    cwd: path.join(root, "apps/web"),
    env: { ...process.env, WEB_PORT: String(WEB_PORT), API_PROXY_TARGET: backend.apiUrl },
    stdio: ["ignore", "ignore", "inherit"],
  },
);
let browser: Browser | undefined;
try {
  // PLAYWRIGHT_CHROMIUM picks an installed browser where Playwright's own is not there.
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM });
  await pollUntil(
    () =>
      fetch(WEB_URL).then(
        (response) => response.ok,
        () => false,
      ),
    { intervalMs: 250, timeoutMs: 60_000, waitingFor: "the web app" },
  );
  const fixture = await seedWindowsStoreFixture({
    apiUrl: backend.apiUrl,
    databaseUrl: backend.databaseUrl,
    email: EMAIL,
    password: PASSWORD,
  });
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: SCALE,
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  const morning = new Date();
  morning.setHours(9, 45, 0, 0);
  await page.clock.setFixedTime(morning);
  const signIn = await page.request.post(`${WEB_URL}/api/auth/sign-in/email`, {
    headers: { origin: WEB_URL },
    data: { email: EMAIL, password: PASSWORD },
  });
  if (!signIn.ok()) throw new Error(`Sign in failed (${signIn.status()})`);
  const plain = path.join(out, "plain");
  const headline = path.join(out, "headline");
  await mkdir(plain, { recursive: true });
  await mkdir(headline, { recursive: true });
  // The "Get started" checklist is for a first day, not for a picture.
  await page.goto(`${WEB_URL}/app`);
  await page.getByRole("button", { name: "Dismiss" }).click();

  const open = async (route: string) => {
    await page.goto(`${WEB_URL}${route}`);
    await page.locator('[data-lares-app-state="ready"]').waitFor({ timeout: 60_000 });
  };
  const shoot = async (name: keyof typeof HEADLINES) => {
    await addWindowFrame(page);
    // No focus ring left over from opening the screen.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1_500);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(plain, `${name}.png`) });
  };

  await open(`/app/${fixture.taskBotId}`);
  await shoot("01-chats");
  await open(`/app/g/${fixture.groupId}`);
  await shoot("02-group");
  await open(`/app/${fixture.tableBotId}`);
  await page.getByRole("button", { name: "Open beside chat" }).last().click();
  await shoot("03-table");
  await open(`/app/${fixture.approvalBotId}`);
  await shoot("04-approval");
  await open("/app?integrations");
  const dialog = page.getByRole("dialog");
  for (const [index, app] of ["Gmail", "Google Calendar"].entries()) {
    await dialog.getByRole("button", { name: `Add ${app}` }).click();
    await dialog.getByText(`${index + 1} connected`).waitFor();
  }
  await shoot("05-apps");
  await shootMercury({
    browser,
    webUrl: WEB_URL,
    session: await context.storageState(),
    viewport: VIEWPORT,
    scale: SCALE,
    file: path.join(plain, "06-mercury.png"),
  });
  await writeHeadlines({
    browser,
    plain,
    out: headline,
    size: { width: VIEWPORT.width * SCALE, height: VIEWPORT.height * SCALE },
  });
} finally {
  await browser?.close();
  web.kill();
  await backend.stop();
  await postgres.stop();
  await rm(dataDir, { recursive: true, force: true });
}

async function addWindowFrame(page: Page) {
  await page.addStyleTag({ content: CAPTION_CSS });
  await page.evaluate((buttons) => {
    const frame = document.createElement("div");
    // A popover sits above the app's dialogs, as the real caption buttons do.
    frame.popover = "manual";
    frame.style.cssText =
      "position:fixed;inset:0 0 auto auto;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none";
    frame.innerHTML = buttons;
    document.body.append(frame);
    frame.showPopover();
  }, CAPTION_BUTTONS);
}
