import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentDesktopEnvelope } from "./agent-desktop-host-screen.js";
import { createAgentDesktopHostScreen } from "./agent-desktop-host-screen.js";
import { hostScreenSteps } from "./host-screen-steps.js";
import type { InstalledApps } from "./installed-apps.js";
import { macInstalledApps, windowsInstalledApps } from "./installed-apps.js";

const scope = { botId: "helper", signal: new AbortController().signal };
const chromeExe = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const startMenu = [
  { name: "Google Chrome", id: "Chrome", target: `"${chromeExe}"` },
  { name: "Settings", id: "windows.immersivecontrolpanel_cw5n1h2txyewy!settings", target: null },
  { name: "Uninstall Chrome", id: "x", target: "C:\\chrome\\uninstall.exe" },
  { name: "Chrome Manual", id: "y", target: "C:\\chrome\\manual.chm" },
  { name: "Twice", id: "a", target: "C:\\a.exe" },
  { name: "Twice", id: "b", target: "C:\\b.exe" },
];
const editor = { id: "w-1", title: "Draft", app_name: "notepad.exe", pid: 1 };
const own = { id: "w-0", title: "Lares", app_name: "Lares.exe", pid: 99 };
const chrome = { id: "w-2", title: "New Tab - Google Chrome", app_name: "chrome.exe", pid: 2 };

/** A Windows computer whose Chrome window appears once Chrome is started. */
function windows(open: object[] = [own, editor]) {
  const state = { open };
  const commands: string[][] = [];
  const launch = vi.fn(async (file: string, args: string[]) => {
    if (args.includes("shell:AppsFolder\\Chrome")) state.open = [own, chrome, editor];
    void file;
  });
  const read = vi.fn(async (_file: string, _args: string[]) =>
    startMenu.map(({ name, id, target }) => `${name}\u001f${id}\u001f${target ?? ""}\r\n`).join(""),
  );
  const run = vi.fn(async (args: readonly string[]): Promise<AgentDesktopEnvelope> => {
    if (args[0] === "list-windows") return { ok: true, data: state.open };
    commands.push([...args]);
    if (args[0] === "find")
      return { ok: true, data: { matches: [{ ref_id: "@s1:e4", role: "textfield" }] } };
    return { ok: true, data: {} };
  });
  const openPage = vi.fn(async (_url: string) => undefined);
  const { front } = createAgentDesktopHostScreen({ run, selfPid: 99 });
  const apps = windowsInstalledApps({ systemRoot: "C:\\Windows", read, launch });
  return { steps: hostScreenSteps({ front, apps, openPage }), commands, launch, read, openPage };
}

describe("steps in front of the person on Windows", () => {
  it("opens Chrome and a new tab without a shell", async () => {
    const pc = windows();
    await expect(
      pc.steps.run(scope, [
        { kind: "open", app: "Google Chrome" },
        { kind: "key", key: "t", modifiers: ["ctrl"] },
      ]),
    ).resolves.toEqual({ completed: 2 });
    expect(pc.launch.mock.calls).toEqual([
      ["C:\\Windows\\explorer.exe", ["shell:AppsFolder\\Chrome"]],
    ]);
    expect(pc.commands).toEqual([["--headed", "press", "--window-id", "w-2", "--", "ctrl+t"]]);
  });

  it("brings an open Chrome forward instead of starting another", async () => {
    const pc = windows([own, editor, chrome]);
    await pc.steps.run(scope, [{ kind: "open", app: "chrome" }]);
    expect(pc.launch).not.toHaveBeenCalled();
    expect(pc.commands).toEqual([["focus-window", "--window-id", "w-2"]]);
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
      await expect(
        pc.steps.run(scope, [
          { kind: "key", key: "t", modifiers: ["ctrl"] },
          { kind: "open", app },
        ]),
      ).resolves.toEqual({ completed: 0, missing: [app] });
    expect(pc.launch).not.toHaveBeenCalled();
    expect(pc.commands).toEqual([]);
    // The one lookup is a constant: no name ever reaches it.
    expect(JSON.stringify(pc.read.mock.calls)).not.toMatch(/Photoshop|calc|evil/);
  });

  it("finds an app installed since the list was read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const pc = windows();
      await pc.steps.run(scope, [{ kind: "open", app: "Chrome" }]);
      vi.setSystemTime(Date.now() + 10_000);
      pc.read.mockResolvedValueOnce("Fresh\u001fFresh\u001fC:\\fresh.exe\r\n");
      const result = await pc.steps.run(scope, [{ kind: "open", app: "Fresh" }]);
      expect(result).not.toHaveProperty("missing");
      expect(pc.launch).toHaveBeenLastCalledWith("C:\\Windows\\explorer.exe", [
        "shell:AppsFolder\\Fresh",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("types into the focused field of the window in front, never its own", async () => {
    const pc = windows();
    await pc.steps.run(scope, [{ kind: "type", text: "--hello" }]);
    expect(pc.commands).toEqual([
      ["focus-window", "--window-id", "w-1"],
      ["find", "--window-id", "w-1", "--state", "focused=true", "--limit", "20"],
      ["--headed", "type", "--", "@s1:e4", "--hello"],
    ]);
    const alone = windows([own]);
    await expect(alone.steps.run(scope, [{ kind: "key", key: "a" }])).resolves.toMatchObject({
      completed: 0,
      problem: "no-window",
    });
    expect(alone.commands).toEqual([]);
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
    const front = {
      windows: async () => [
        { id: "7", app: "Google Chrome", programs: ["google chrome", "com.google.chrome"] },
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
