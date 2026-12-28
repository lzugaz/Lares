import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostScreenStep } from "./host-screen.js";
import { HostScreenError } from "./host-screen.js";
import type { FrontStep, FrontWindow, HostScreenFront } from "./host-screen-steps.js";
import { hostScreenSteps } from "./host-screen-steps.js";
import type { InstalledApps, StartMenuEntry } from "./installed-apps.js";
import { macInstalledApps, windowsInstalledApps } from "./installed-apps.js";

const scope = { botId: "helper", signal: new AbortController().signal };
const chromeExe = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const startMenu: StartMenuEntry[] = [
  ["Google Chrome", "Chrome", `"${chromeExe}"`],
  ["Settings", "windows.immersivecontrolpanel_cw5n1h2txyewy!settings", ""],
  ["Uninstall Chrome", "x", "C:\\chrome\\uninstall.exe"],
  ["Chrome Manual", "y", "C:\\chrome\\manual.chm"],
  ["Twice", "a", "C:\\a.exe"],
  ["Twice", "b", "C:\\b.exe"],
];
const window = (id: string, app: string, title: string, minimized = false): FrontWindow => ({
  id,
  app,
  title,
  programs: [app.toLowerCase(), `${app.toLowerCase()}.exe`],
  ...(minimized ? { minimized } : {}),
});
const editor = window("w-1", "notepad", "Draft");
const chrome = window("w-2", "chrome", "Example - Google Chrome");
const newTab: HostScreenStep = { kind: "key", key: "t", modifiers: ["ctrl"], inBrowser: "open" };
const closeTab: HostScreenStep = { kind: "key", key: "w", modifiers: ["ctrl"], inBrowser: "only" };

/** A Windows computer whose Chrome window appears once Chrome is started. */
function windows(open: FrontWindow[] = [editor], options: { stuck?: boolean } = {}) {
  let shown = open;
  const sent: [string, FrontStep][] = [];
  const focused: string[] = [];
  const raise = (found: FrontWindow) => {
    const { minimized: _, ...restored } = found;
    shown = [restored, ...shown.filter((other) => other.id !== found.id)];
  };
  const front: HostScreenFront = {
    verifies: true,
    windows: async () => shown,
    async focus(found) {
      focused.push(found.id);
      raise(found);
    },
    async perform(found, step) {
      sent.push([found.id, step]);
      // A browser names the window after the tab it now shows.
      if (!options.stuck) raise({ ...found, title: `${found.title} +` });
    },
  };
  const launch = vi.fn(async (_file: string, args: string[]) => {
    if (args.includes("shell:AppsFolder\\Chrome")) raise(chrome);
    if (args.includes("shell:AppsFolder\\Fresh")) raise(window("w-4", "fresh", "Fresh"));
  });
  const read = vi.fn(async () => startMenu);
  const openPage = vi.fn(async (_url: string) => {
    if (!options.stuck) raise(window("w-2", "chrome", "Page - Google Chrome"));
  });
  const openBrowser = vi.fn(async () => raise(window("w-3", "msedge", "New tab")));
  const apps = windowsInstalledApps({ systemRoot: "C:\\Windows", read, launch });
  const steps = hostScreenSteps({ front, apps, openPage, openBrowser });
  return { steps, sent, focused, launch, read, openPage, openBrowser };
}

describe("steps in front of the person on Windows", () => {
  it("opens Chrome and leaves its own new tab as the new tab", async () => {
    const pc = windows();
    await expect(
      pc.steps.run(scope, [{ kind: "open", app: "Google Chrome" }, newTab]),
    ).resolves.toEqual({ completed: 2 });
    expect(pc.launch.mock.calls).toEqual([
      ["C:\\Windows\\explorer.exe", ["shell:AppsFolder\\Chrome"]],
    ]);
    expect(pc.sent).toEqual([]);
  });

  it("brings an open Chrome forward instead of starting another", async () => {
    const pc = windows([editor, chrome]);
    await pc.steps.run(scope, [{ kind: "open", app: "chrome" }]);
    expect(pc.launch).not.toHaveBeenCalled();
    expect(pc.focused).toEqual(["w-2"]);
  });

  it("sends a tab command to the browser, wherever it is", async () => {
    for (const open of [
      [chrome, editor],
      [editor, chrome],
      [editor, { ...chrome, minimized: true }],
    ]) {
      const pc = windows(open);
      await expect(pc.steps.run(scope, [newTab])).resolves.toEqual({ completed: 1 });
      expect(pc.sent).toEqual([["w-2", newTab]]);
    }
  });

  it("opens the usual browser for a new tab, and nothing for the other tab commands", async () => {
    const pc = windows();
    await expect(pc.steps.run(scope, [closeTab])).resolves.toMatchObject({
      completed: 0,
      problem: "no-browser",
    });
    expect(pc.openBrowser).not.toHaveBeenCalled();
    await expect(pc.steps.run(scope, [newTab])).resolves.toEqual({ completed: 1 });
    expect(pc.openBrowser).toHaveBeenCalledOnce();
    expect(pc.sent).toEqual([]);
  });

  it("says so when a tab command changed nothing", async () => {
    vi.useFakeTimers();
    try {
      const pc = windows([chrome], { stuck: true });
      const result = pc.steps.run(scope, [newTab]);
      await vi.runAllTimersAsync();
      await expect(result).resolves.toMatchObject({ completed: 0, problem: "no-effect" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives a page to the named browser as one argument", async () => {
    const pc = windows();
    await pc.steps.run(scope, [
      { kind: "url", url: "https://example.com/?a=1&calc", browser: "Google Chrome" },
    ]);
    await pc.steps.run(scope, [{ kind: "url", url: "https://example.com/" }]);
    expect(pc.launch.mock.calls).toEqual([[chromeExe, ["https://example.com/?a=1&calc"]]]);
    expect(pc.openPage.mock.calls).toEqual([["https://example.com/"]]);
  });

  it("runs nothing when an app is not installed, whatever its name looks like", async () => {
    const pc = windows();
    for (const app of [
      "Photoshop",
      "calc & del *",
      "..\\..\\evil.exe",
      "Uninstall Chrome",
      "Chrome Manual",
      "Twice",
    ])
      await expect(pc.steps.run(scope, [closeTab, { kind: "open", app }])).resolves.toEqual({
        completed: 0,
        missing: [app],
      });
    expect(pc.launch).not.toHaveBeenCalled();
    expect(pc.sent).toEqual([]);
  });

  it("finds an app installed since the list was read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const pc = windows();
      await pc.steps.run(scope, [{ kind: "open", app: "Chrome" }]);
      vi.setSystemTime(Date.now() + 10_000);
      pc.read.mockResolvedValueOnce([["Fresh", "Fresh", "C:\\fresh.exe"]]);
      const result = await pc.steps.run(scope, [{ kind: "open", app: "Fresh" }]);
      expect(result).not.toHaveProperty("missing");
      expect(pc.launch).toHaveBeenLastCalledWith("C:\\Windows\\explorer.exe", [
        "shell:AppsFolder\\Fresh",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("types into the window in front, and says when there is none or it refuses", async () => {
    const pc = windows();
    await pc.steps.run(scope, [{ kind: "type", text: "--hello" }]);
    expect(pc.sent).toEqual([["w-1", { kind: "type", text: "--hello" }]]);
    await expect(windows([]).steps.run(scope, [{ kind: "key", key: "a" }])).resolves.toMatchObject({
      completed: 0,
      problem: "no-window",
    });
    const refusing = hostScreenSteps({
      front: {
        windows: async () => [editor],
        perform: async () => {
          throw new HostScreenError("Runs as administrator.", "admin");
        },
      },
      apps: windowsInstalledApps({ systemRoot: "C:\\Windows", read: async () => [] }),
      openPage: async () => undefined,
    });
    await expect(refusing.run(scope, [{ kind: "key", key: "a" }])).resolves.toEqual({
      completed: 0,
      error: "Runs as administrator.",
      problem: "admin",
    });
  });
});

describe("going to a page", () => {
  const go: HostScreenStep = { kind: "url", url: "https://example.org/", currentTab: true };

  /** A browser whose address box takes the address, then Return. */
  function browser(options: { title?: string; reachable?: boolean; loads?: boolean } = {}) {
    let title = options.title ?? "Inbox - Google Chrome";
    const keys: string[] = [];
    const openPage = vi.fn(async (_url: string) => {
      title = "Opened - Google Chrome";
    });
    const steps = hostScreenSteps({
      front: {
        windows: async () => [window("w-2", "chrome", title)],
        focus: async () => undefined,
        atAddressBar: () => options.reachable !== false,
        perform: async (_window, step) => {
          keys.push(step.kind === "type" ? step.text : step.kind === "key" ? step.key : step.kind);
          if (step.kind === "key" && step.key === "return" && options.loads !== false)
            title = "Example - Google Chrome";
        },
      },
      apps: windowsInstalledApps({ systemRoot: "C:\\Windows", read: async () => [] }),
      openPage,
    });
    return { steps, keys, openPage };
  }

  it("says typing went unchecked, and a page that showed did not", async () => {
    const pc = browser();
    await expect(pc.steps.run(scope, [go, { kind: "type", text: "hi" }])).resolves.toEqual({
      completed: 2,
      unchecked: true,
    });
  });

  it("goes there in the tab in use", async () => {
    const pc = browser();
    await expect(pc.steps.run(scope, [go])).resolves.toEqual({ completed: 1 });
    expect(pc.keys).toEqual(["l", "https://example.org/", "delete", "return"]);
    expect(pc.openPage).not.toHaveBeenCalled();
  });

  it("types nothing when the address box cannot be reached, and opens no tab instead", async () => {
    const pc = browser({ reachable: false });
    await expect(pc.steps.run(scope, [go])).resolves.toMatchObject({ problem: "no-effect" });
    expect(pc.keys).toEqual(["l"]);
    expect(pc.openPage).not.toHaveBeenCalled();
  });

  it("is not done when the page never comes", async () => {
    const pc = browser({ loads: false });
    await expect(pc.steps.run(scope, [go])).resolves.toMatchObject({ problem: "no-effect" });
  });

  it("leaves a tab showing Lares where it is", async () => {
    const pc = browser({ title: "Lares - Google Chrome" });
    await expect(pc.steps.run(scope, [go])).resolves.toEqual({ completed: 1 });
    expect(pc.keys).toEqual([]);
    expect(pc.openPage).toHaveBeenCalledWith("https://example.org/");
  });
});

describe("installed Mac apps", () => {
  let root: string | undefined;
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("opens a bundle by path with an argument array, found only by its installed name", async () => {
    root = await mkdtemp(path.join(tmpdir(), "lares-apps-"));
    const bundle = path.join(root, "Google Chrome.app");
    await mkdir(path.join(bundle, "Contents"), { recursive: true });
    await writeFile(
      path.join(bundle, "Contents", "Info.plist"),
      "<key>CFBundleIdentifier</key><string>com.google.Chrome</string>",
    );
    const run = vi.fn(async (_file: string, _args: string[]) => undefined);
    const apps: InstalledApps = macInstalledApps({ roots: [root], run });
    let title = "New Tab";
    run.mockImplementation(async (_file, args) => {
      if (args.includes("https://example.com/")) title = "Example Domain";
    });
    const front = {
      windows: async () => [
        { id: "7", app: "Google Chrome", title, programs: ["google chrome", "com.google.chrome"] },
      ],
      perform: vi.fn(async () => undefined),
    };
    const steps = hostScreenSteps({ front, apps, openPage: async () => undefined });
    await expect(
      steps.run(scope, [
        { kind: "open", app: "Google Chrome" },
        { kind: "key", key: "t", modifiers: ["cmd"] },
        { kind: "url", url: "https://example.com/", browser: "chrome" },
      ]),
    ).resolves.toEqual({ completed: 3 });
    expect(run.mock.calls).toEqual([
      ["/usr/bin/open", [bundle]],
      ["/usr/bin/open", ["-a", bundle, "https://example.com/"]],
    ]);
    expect(front.perform).toHaveBeenCalledOnce();
    await expect(steps.run(scope, [{ kind: "open", app: bundle }])).resolves.toEqual({
      completed: 0,
      missing: [bundle],
    });
  });
});
