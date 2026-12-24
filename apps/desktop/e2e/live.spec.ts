import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LaresDesktop } from "@lares/contracts";
import type { ElectronApplication } from "@playwright/test";
import { _electron as electron, expect, test } from "@playwright/test";
import { shownWindow } from "./shown-window.js";

type AppWindow = typeof window & { laresDesktop: LaresDesktop; control: Promise<string> };

// Live runs on macOS and Windows; only Windows lets a test runner record the screen.
test.skip(process.platform !== "win32");

const SHORTCUT = "CommandOrControl+Shift+L";

let server: Server;
let userData: string;
let app: ElectronApplication | undefined;

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const json = (value: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (request.url === "/api/monitoring/config") return json({ dsn: null });
    if (request.url === "/api/devices/pair") return json({ token: "test-token", deviceId: "pc" });
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>Lares</title><main>Ready</main>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  userData = await mkdtemp(path.join(tmpdir(), "lares-live-e2e-"));
});

test.afterAll(async () => {
  await app?.close();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(userData, { recursive: true, force: true });
});

test("Live starts, sees the screen, hears the microphone and closes", async () => {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("fixture has no port");
  app = await electron.launch({
    args: [".", "--use-fake-device-for-media-stream"],
    cwd: path.resolve(import.meta.dirname, ".."),
    env: {
      ...process.env,
      LARES_PERFORMANCE_USER_DATA: userData,
      LARES_WEB_URL: `http://127.0.0.1:${address.port}`,
    },
  });
  // The person's "Allow", and their keys: a test cannot press a system-wide shortcut.
  await app.evaluate(({ dialog, globalShortcut }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    const pressed: Record<string, () => void> = {};
    (globalThis as { pressed?: typeof pressed }).pressed = pressed;
    globalShortcut.register = (key: string, press: () => void) => {
      pressed[key] = press;
      return true;
    };
  });
  const press = (key: string) =>
    app!.evaluate((_electron, name) => {
      (globalThis as unknown as { pressed: Record<string, () => void> }).pressed[name]!();
    }, key);
  const main = await shownWindow(app);
  await main.evaluate(async (accelerator) => {
    const { live } = (window as unknown as AppWindow).laresDesktop;
    await live!.update({ enabled: true, accelerator });
  }, SHORTCUT);
  await press(SHORTCUT);
  const liveBar = () => app!.windows().find((page) => page.url().includes("/app/live"));
  await expect.poll(() => liveBar()?.url()).toBeTruthy();
  const bar = liveBar()!;
  await bar.waitForLoadState();

  const started = await bar.evaluate(async () => {
    const live = (window as unknown as AppWindow).laresDesktop.live!;
    const frame = new Promise<string>((resolve) => live.onFrame(resolve));
    (window as unknown as AppWindow).control = new Promise((resolve) => live.onControl(resolve));
    const start = await live.begin("Assistant");
    return { start, frame: start?.problem === null ? (await frame).slice(0, 4) : null };
  });
  expect(started).toEqual({
    start: { problem: null, deviceId: "pc" },
    // How every base64 JPEG begins.
    frame: "/9j/",
  });

  const recorded = await bar.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    const audio = new Promise<number>((resolve) => {
      recorder.ondataavailable = (event) => resolve(event.data.size);
    });
    recorder.start();
    setTimeout(() => recorder.stop(), 1_000);
    return audio;
  });
  expect(recorded).toBeGreaterThan(0);

  await press("Escape");
  expect(await bar.evaluate(() => (window as unknown as AppWindow).control)).toBe("paused");

  const closed = bar.waitForEvent("close");
  await bar
    .evaluate(() => (window as unknown as AppWindow).laresDesktop.live!.close())
    .catch(() => undefined);
  await closed;
});
