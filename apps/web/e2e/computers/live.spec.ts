import type { LaresDesktop } from "@lares/contracts";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

// These count what reached the one emulated computer, so they take turns.
test.describe.configure({ mode: "default" });

const JPEG = "/9j/4AAQSkZJRgABAQEASABIAAD/2Q==";

interface LiveFixture {
  calls: string[];
  /** Makes a sound for as long as a short sentence takes. */
  speak: () => Promise<void>;
}

/** The Windows app's bridge: no system speech, so what is said is recorded and transcribed. */
async function windowsDesktop(page: Page, jpeg: string) {
  await page.addInitScript((jpeg) => {
    const calls: string[] = [];
    const note = (call: string) => async () => void calls.push(call);
    let gain: GainNode | undefined;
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
          onFrame: () => () => {},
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
          computer: async () => ({ deviceId: "emulated-device", allowed: true }),
          openSettings: note("openSettings"),
          close: note("closeBox"),
        },
      },
    });
  }, jpeg);
}

const fixture = <T>(page: Page, read: (live: LiveFixture) => T | Promise<T>) =>
  page.evaluate(`(${read.toString()})(window.liveFixture)`) as Promise<T>;

/** Requests go to the emulated computer, and none of them may reach a chat. */
function watchChats(page: Page) {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (/\/rpc\/threads\/(send|followUp|shareScreen)$/.test(request.url()))
      sent.push(request.url());
  });
  return sent;
}

async function deviceRequests(page: Page, method: string) {
  const api = process.env.API_URL ?? "http://127.0.0.1:3110";
  const all = (await (await page.request.get(`${api}/__e2e/user-device-requests`)).json()) as {
    request: { method: string; steps?: unknown };
  }[];
  return all.filter(({ request }) => request.method === method).map(({ request }) => request);
}

test("Live does what is said on the computer, and stops", async ({ page }, testInfo) => {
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
  const chats = watchChats(page);
  await page.goto("/app/live");
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();

  // One lost attempt does not leave the bar deaf.
  await speak(null);
  await expect(page.getByText("Speech is not ready yet.")).toBeVisible();

  const before = (await deviceRequests(page, "screenRun")).length;
  await speak("open up google chrome and open new tab");
  await expect.poll(async () => (await deviceRequests(page, "screenRun")).length).toBe(before + 1);
  await expect(page.getByText("Listening", { exact: true })).toBeVisible();

  await speak("press ctrl enter");
  await captureScreenshot(page, testInfo, "live-bar");
  expect(await deviceRequests(page, "screenRun")).toHaveLength(before + 1);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect.poll(async () => (await deviceRequests(page, "screenRun")).length).toBe(before + 2);
  expect(chats).toEqual([]);

  await page.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => fixture(page, (live) => live.calls.at(-1))).toBe("close");
});

test("Live says why it could not start and tries again", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 400, height: 260 });
  await signup(page, `live-retry-${Date.now()}@lares.test`, "password12", "Live Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  await page.addInitScript(() => {
    const { live } = (window as unknown as { laresDesktop: LaresDesktop }).laresDesktop;
    const begin = live!.begin;
    let refused = true;
    live!.begin = async (name) => {
      if (!refused) return begin(name);
      refused = false;
      return { problem: "permissions", deviceId: null };
    };
  });
  await page.goto("/app/live");
  await expect(page.getByText("Could not start", { exact: true })).toBeVisible();
  await captureScreenshot(page, testInfo, "live-could-not-start");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Could not start", { exact: true })).toHaveCount(0);
});

test("the box works the computer itself, asks first, and hands over only when told", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 440, height: 260 });
  await signup(page, `ask-screen-${Date.now()}@lares.test`, "password12", "Ask Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  // A desktop app whose box is a see-through window: the page says how tall it is.
  await page.exposeFunction("fitBox", (height: number) =>
    page.setViewportSize({ width: 440, height }),
  );
  await page.addInitScript(() => {
    const { askScreen } = (window as unknown as { laresDesktop: LaresDesktop }).laresDesktop;
    const fit = (window as unknown as { fitBox: (height: number) => Promise<void> }).fitBox;
    askScreen!.resize = fit;
  });
  const chats = watchChats(page);
  await page.goto("/app/ask-screen");
  const box = page.getByRole("textbox", { name: "What to do" });
  await box.fill("open up google chrome and open new tab");
  await box.press("Enter");
  await expect(page.getByText("Done", { exact: true })).toBeVisible();
  expect((await deviceRequests(page, "screenRun")).at(-1)?.steps).toEqual([
    { kind: "open", app: "Google Chrome" },
    { kind: "key", key: "t", modifiers: ["cmd"], inBrowser: "open" },
  ]);

  await box.fill("press enter");
  await box.press("Enter");
  const ran = (await deviceRequests(page, "screenRun")).length;
  await captureScreenshot(page, testInfo, "screen-helper-asks");
  // Grown for the question, and back to one line once there is nothing to answer.
  expect(page.viewportSize()!.height).toBeGreaterThan(100);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByText("Nothing was done.")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  // Only the person closes the box; it stayed open after the requests above.
  await expect
    .poll(() => fixture(page, (live) => live.calls.filter((call) => call === "closeBox")))
    .toHaveLength(1);
  expect(await deviceRequests(page, "screenRun")).toHaveLength(ran);
  expect(chats).toEqual([]);

  await page.reload();
  await expect.poll(() => page.viewportSize()!.height).toBeLessThan(70);
  await box.fill("hi");
  await page.getByRole("button", { name: /^Send to / }).click();
  await expect.poll(() => chats.length).toBe(1);
});

test("a tap of the shortcut listens, and a pause does what was said", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 440, height: 260 });
  await signup(page, `ask-tap-${Date.now()}@lares.test`, "password12", "Tap Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  await page.route(/\/rpc\/voice\/status$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.json.transcribe = true;
    await route.fulfill({ response, json: body });
  });
  await page.route("**/api/voice/transcribe", (route) =>
    route.fulfill({ json: { text: "Hey Mercury, open up a new tab." } }),
  );
  await page.goto("/app/ask-screen");
  const box = page.getByRole("textbox", { name: "What to do" });
  await expect(box).toHaveAttribute("placeholder", "Listening. Say “send”, or pause.");
  await captureScreenshot(page, testInfo, "ask-screen-listening");
  const before = (await deviceRequests(page, "screenRun")).length;
  await fixture(page, (live) => live.speak());
  await expect(page.getByText("Done", { exact: true })).toBeVisible();
  expect((await deviceRequests(page, "screenRun")).slice(before)).toMatchObject([
    { steps: [{ kind: "key", key: "t", inBrowser: "open" }] },
  ]);
});

test("the box says what is missing instead of staying silent", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 440, height: 260 });
  await signup(page, `ask-deaf-${Date.now()}@lares.test`, "password12", "Deaf Tester");
  await completeOnboarding(page);
  await windowsDesktop(page, JPEG);
  let transcribe = false;
  await page.route(/\/rpc\/voice\/status$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.json.transcribe = transcribe;
    await route.fulfill({ response, json: body });
  });
  // The desktop app's browser engine has no speech service of its own.
  await page.addInitScript(() => {
    Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined });
  });
  await page.goto("/app/ask-screen");
  await expect(page.getByText(/Nothing here can turn speech into text/)).toBeVisible();
  await captureScreenshot(page, testInfo, "ask-screen-no-transcriber");
  await page.getByRole("button", { name: "Open settings" }).click();
  await expect.poll(() => fixture(page, (live) => live.calls)).toContain("openSettings");

  // Connected since; nobody speaks.
  transcribe = true;
  await page.reload();
  await expect(page.getByText(/No sound is coming from/)).toBeVisible({ timeout: 20_000 });
  await captureScreenshot(page, testInfo, "ask-screen-nothing-heard");
});
