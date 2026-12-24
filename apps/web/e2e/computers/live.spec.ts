import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

const JPEG = "/9j/4AAQSkZJRgABAQEASABIAAD/2Q==";

interface LiveFixture {
  calls: string[];
  /** Makes a sound for as long as a short sentence takes. */
  speak: () => Promise<void>;
  frame: (jpeg: string) => void;
}

/** The Windows app's bridge: no system speech, so what is said is recorded and transcribed. */
async function windowsDesktop(page: Page, jpeg: string) {
  await page.addInitScript((jpeg) => {
    const calls: string[] = [];
    const note = (call: string) => async () => void calls.push(call);
    let gain: GainNode | undefined;
    let onFrame: (frame: string) => void = () => undefined;
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const microphone = context.createMediaStreamDestination();
      const sound = context.createOscillator();
      const level = context.createGain();
      level.gain.value = 0;
      sound.connect(level).connect(microphone);
      sound.start();
      await context.resume();
      // The level meter opens a microphone of its own; the newest one is not always the ears'.
      const previous = gain;
      gain = {
        gain: {
          set value(next: number) {
            level.gain.value = next;
            if (previous) previous.gain.value = next;
          },
        },
      } as unknown as GainNode;
      return microphone.stream;
    };
    // The page's policy refuses this in the app; the development server sends no policy.
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (String(input).startsWith("data:")) throw new TypeError("Failed to fetch");
      return realFetch(input, init);
    };
    const fixture: LiveFixture = {
      calls,
      async speak() {
        if (gain) gain.gain.value = 0.6;
        await new Promise((resolve) => setTimeout(resolve, 900));
        if (gain) gain.gain.value = 0;
      },
      frame: (jpeg) => onFrame(jpeg),
    };
    Object.assign(window, { liveFixture: fixture });
    Object.defineProperty(window, "laresDesktop", {
      value: {
        platform: "win32",
        window: {
          close: async () => {},
          minimize: async () => {},
          toggleMaximize: async () => {},
          state: async () => ({ minimized: false, maximized: false, fullScreen: false }),
        },
        oauth: { onCallback: () => () => {} },
        live: {
          state: async () => null,
          update: async () => null,
          open: note("open"),
          begin: async () => {
            calls.push("begin");
            return { problem: null, deviceId: "emulated-device" };
          },
          working: async () => {},
          expand: async () => {},
          release: note("release"),
          close: note("close"),
          onFrame: (listener: (frame: string) => void) => {
            onFrame = listener;
            return () => {};
          },
          onControl: () => () => {},
        },
        askScreen: {
          state: async () => null,
          update: async () => null,
          take: async () => ({
            image: `data:image/jpeg;base64,${jpeg}`,
            kind: "window",
            needsPermission: false,
          }),
          onShow: () => () => {},
          openChat: async () => {},
          close: async () => {},
        },
      },
    });
  }, jpeg);
}

const fixture = <T>(page: Page, read: (live: LiveFixture) => T | Promise<T>) =>
  page.evaluate(`(${read.toString()})(window.liveFixture)`) as Promise<T>;

test("Live starts, works the computer from speech, and stops", async ({ page }, testInfo) => {
  await signup(page, `live-${Date.now()}@lares.test`, "password12", "Live Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  await page.route(/\/rpc\/voice\/status$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.json.transcribe = true;
    await route.fulfill({ response, json: body });
  });
  const said: Array<string | null> = [];
  await page.route("**/api/voice/transcribe", (route) => {
    const text = said.shift();
    return text
      ? route.fulfill({ json: { text } })
      : route.fulfill({ status: 503, json: { error: "Speech is not ready yet." } });
  });
  const speak = async (text: string | null) => {
    said.push(text);
    await fixture(page, (live) => live.speak());
    await expect.poll(() => said.length).toBe(0);
  };
  const requests = async (method: string) => {
    const api = process.env.API_URL ?? "http://127.0.0.1:3110";
    const all = (await (await page.request.get(`${api}/__e2e/user-device-requests`)).json()) as {
      request: { method: string };
    }[];
    return all.filter(({ request }) => request.method === method).length;
  };

  await page.goto("/app/live");
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();
  const frame = page.waitForResponse(
    (response) =>
      response.url().endsWith("/threads/shareScreen") &&
      Boolean(response.request().postData()?.includes('"frame"')),
  );
  await page.evaluate((jpeg) => {
    (window as unknown as { liveFixture: LiveFixture }).liveFixture.frame(jpeg);
  }, JPEG);
  expect((await frame).ok()).toBe(true);

  // One lost attempt does not leave the bar deaf.
  await speak(null);
  await expect(page.getByText("Speech is not ready yet.")).toBeVisible();

  const looks = await requests("screenObserve");
  await speak("look at TextEdit on my computer");
  // Looking needs no approval while Live is on.
  await expect.poll(() => requests("screenObserve")).toBeGreaterThan(looks);
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();

  const acts = await requests("screenAct");
  await speak('type "hello" in a new TextEdit document on my computer');
  await page.getByRole("button", { name: "Approve" }).click();
  await expect.poll(() => requests("screenAct")).toBeGreaterThan(acts);
  await captureScreenshot(page, testInfo, "live-bar");

  const ended = page.waitForResponse(/\/rpc\/live\/end$/);
  await page.getByRole("button", { name: "Stop" }).click();
  expect((await ended).ok()).toBe(true);
  await expect.poll(() => fixture(page, (live) => live.calls.at(-1))).toBe("close");
});

test("Live says why it could not start and tries again", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 400, height: 260 });
  await signup(page, `live-retry-${Date.now()}@lares.test`, "password12", "Live Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  let failing = true;
  await page.route(/\/rpc\/live\/start$/, (route) =>
    failing ? route.fulfill({ status: 500, json: {} }) : route.continue(),
  );
  await page.goto("/app/live");
  await expect(page.getByText("Could not start", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "live-could-not-start");
  failing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Could not start", { exact: true })).toHaveCount(0);
});

test("a question with a screenshot attached is sent", async ({ page }) => {
  await signup(page, `ask-screen-${Date.now()}@lares.test`, "password12", "Ask Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  await page.goto("/app/ask-screen");
  await expect(page.getByAltText("Screenshot")).toBeVisible();
  await page.getByRole("textbox", { name: "Your question" }).fill("hi");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("button", { name: "Open in Lares" })).toBeVisible();
});
