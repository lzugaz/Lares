import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { HostScreen, HostScreenStep } from "@lares/adapters/host-screen";
import { SCREEN_DRIVER_BLOCKED_MESSAGE } from "@lares/adapters/host-screen";
import { launchDetached } from "@lares/adapters/installed-apps";
import { matchScreenCommand } from "@lares/core";
import { pollUntil } from "@lares/core/retry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDesktopHostScreen, screenDriverInstaller } from "./host-screen.js";
import { SCREEN_DRIVER_RELEASES } from "./screen-driver-releases.js";
import { windowsSystem } from "./windows/system.js";

const scope = { botId: "bot-1", signal: new AbortController().signal };
const PAGE = `<!doctype html><title>LaresPage</title>
<input autofocus oninput="document.title = 'typed ' + this.value">
<div style="height:8000px"></div>
<script>onscroll = () => { document.title = 'scrolled'; };</script>`;
const COUNT_TABS = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$tab = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::TabItem)
$total = 0
foreach ($handle in $env:LARES_WINDOWS -split ',') {
  $window = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr][long]$handle)
  $total += $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tab).Count
}
$total`;

// Drives a real browser on CI's Windows runner, with the downloaded driver unable to start.
describe.runIf(process.platform === "win32" && process.env.CI)("Windows without the driver", () => {
  let dir: string;
  let server: Server;
  let url: string;
  let screen: HostScreen;
  let blockedDriver: string;
  let driverStarts = 0;

  const windows = () => {
    const system = windowsSystem();
    return system
      .windows()
      .filter((window) => !window.owned && !window.tool && !window.cloaked)
      .map((window) => ({
        ...window,
        program: system.program(window.pid)?.split("\\").at(-1)?.toLowerCase() ?? "",
      }));
  };
  const browsers = () => windows().filter(({ program }) => /^(msedge|chrome)\.exe$/.test(program));
  const frontProgram = () => {
    const system = windowsSystem();
    const front = system.rootOwner(system.foreground());
    return windows().find((window) => window.handle === front)?.program;
  };

  /** Asked of Windows' own accessibility tree, apart from anything under test. */
  async function tabs(): Promise<number> {
    const handles = browsers().map((window) => window.handle);
    if (!handles.length) return 0;
    const { stdout } = await promisify(execFile)(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", COUNT_TABS],
      { env: { ...process.env, LARES_WINDOWS: handles.join(",") } },
    );
    return Number(stdout.trim());
  }

  async function seen<T>(what: string, look: () => T | Promise<T>) {
    await pollUntil(async () => Boolean(await look()), {
      intervalMs: 250,
      timeoutMs: 20_000,
      onTimeout: () => {
        throw new Error(
          `Never saw ${what}: ${JSON.stringify(windows().map((w) => [w.program, w.title]))}`,
        );
      },
    });
  }

  /** A browser builds its accessibility tree on first asking, so the count settles. */
  async function tabCount(expected: number) {
    let last = -1;
    await seen(`${expected} tabs`, async () => {
      last = await tabs();
      return last === expected;
    }).catch((error) => {
      throw new Error(`${error.message} (counted ${last})`);
    });
  }

  /** What the box does with these words: the same routing, then the same steps. */
  async function say(words: string) {
    const steps = matchScreenCommand(words, "win32")?.steps as HostScreenStep[] | undefined;
    expect(steps, words).toBeDefined();
    const from = performance.now();
    const result = await screen.run!(scope, steps!);
    console.log(`"${words}": ${Math.round(performance.now() - from)} ms`, JSON.stringify(result));
    return result;
  }

  beforeAll(async () => {
    // A new runner's browsers would otherwise greet with their first-run pages.
    for (const [key, name, value] of [
      ["Microsoft\\Edge", "HideFirstRunExperience", "1"],
      ["Microsoft\\Edge", "StartupBoostEnabled", "0"],
      ["Microsoft\\Edge", "RestoreOnStartup", "5"],
      ["Google\\Chrome", "DefaultBrowserSettingEnabled", "0"],
      ["Google\\Chrome", "PromotionalTabsEnabled", "0"],
      ["Google\\Chrome", "RestoreOnStartup", "5"],
    ])
      execFileSync("reg.exe", [
        "add",
        `HKLM\\SOFTWARE\\Policies\\${key}`,
        "/v",
        name!,
        "/t",
        "REG_DWORD",
        "/d",
        value!,
        "/f",
      ]);
    server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    dir = await mkdtemp(path.join(tmpdir(), "lares-native-"));
    // The real driver, which Windows is then told never to run.
    blockedDriver = await screenDriverInstaller({
      dir: path.join(dir, "bin"),
      fetch: (address) => fetch(address),
      release: SCREEN_DRIVER_RELEASES.win32,
    })();
    // Where a code integrity policy already refuses it, nothing else is needed.
    if (!process.env.LARES_CI_DRIVER_DENIED_BY_POLICY)
      execFileSync("icacls.exe", [blockedDriver, "/deny", "*S-1-1-0:(X)"]);
    console.log("default browser:", windowsSystem().defaultBrowser());
    screen = createDesktopHostScreen({
      platform: "win32",
      driver: async () => {
        driverStarts += 1;
        return blockedDriver;
      },
      home: path.join(dir, "home"),
      permissions: {
        isTrustedAccessibilityClient: () => false,
        getMediaAccessStatus: () => "denied",
        requestScreenCapture: async () => [],
      },
      locked: () => false,
      openPage: (address) =>
        launchDetached("rundll32.exe", ["url.dll,FileProtocolHandler", address]),
    })!;
  }, 180_000);

  afterAll(async () => {
    await screen?.close();
    server?.close();
    for (const image of ["msedge.exe", "chrome.exe", "notepad.exe"])
      try {
        execFileSync("taskkill.exe", ["/F", "/IM", image], { stdio: "ignore" });
      } catch {
        // None was running.
      }
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  });

  it("reads the Start menu without PowerShell", async () => {
    const from = performance.now();
    const { installed } = await screen.apps!(scope);
    console.log(`Start menu: ${installed.length} apps, ${Math.round(performance.now() - from)} ms`);
    console.log(JSON.stringify(installed));
    expect(installed).toEqual(expect.arrayContaining(["Notepad", "Microsoft Edge"]));
  }, 60_000);

  it("opens a new tab with the browser in front, behind, minimized and closed", async () => {
    await say("open Microsoft Edge");
    await seen("Edge in front", () => frontProgram() === "msedge.exe");
    await seen("a tab", async () => (await tabs()) >= 1);
    const start = await tabs();

    await expect(say("open up a new tab")).resolves.toEqual({ completed: 1 });
    await tabCount(start + 1);

    await say("open Notepad");
    await seen("Notepad in front", () => frontProgram() === "notepad.exe");
    await expect(say("Hey Mercury, open me a new tab")).resolves.toEqual({ completed: 1 });
    await tabCount(start + 2);
    expect(frontProgram()).toBe("msedge.exe");

    await say("minimize the window");
    await seen("Edge minimized", () => browsers().every((window) => window.minimized));
    await expect(say("open a new tab for me")).resolves.toEqual({ completed: 1 });
    await tabCount(start + 3);
    expect(frontProgram()).toBe("msedge.exe");

    await expect(say("close the tab")).resolves.toEqual({ completed: 1 });
    await tabCount(start + 2);

    const system = windowsSystem();
    await seen("no browser window", () => {
      for (const window of browsers()) system.close(window.handle);
      return browsers().length === 0;
    });
    await expect(say("close the tab")).resolves.toMatchObject({
      completed: 0,
      problem: "no-browser",
    });
    await expect(say("open up a new tab")).resolves.toEqual({ completed: 1 });
    await seen("a browser again", () => browsers().length === 1);
    await seen("its tab", async () => (await tabs()) >= 1);
  }, 180_000);

  it("types into a page and scrolls it", async () => {
    await screen.run!(scope, [{ kind: "url", url }], { report: true });
    await seen("the page", () => browsers().some(({ title }) => title.startsWith("LaresPage")));
    await sleep(500);
    await expect(say("type héllo from Mercury ✓")).resolves.toEqual({ completed: 1 });
    await seen("the typed text", () =>
      browsers().some(({ title }) => title.startsWith("typed héllo from Mercury ✓")),
    );
    await expect(say("scroll down")).resolves.toEqual({ completed: 1 });
    await seen("the page scrolled", () =>
      browsers().some(({ title }) => title.startsWith("scrolled")),
    );
  }, 90_000);

  // Ten tries of each, so what is reported is how often it truly worked, not one good run.
  it("completes the simple commands at least nine times in ten", async () => {
    const tries = 10;
    const tally: Record<string, { done: number; step: number[]; shown: number[] }> = {};
    /** The browser's own count, from its window title: "Page and 2 more pages - …". */
    const pages = () => {
      const title = browsers()[0]?.title ?? "";
      return Number(/ and (\d+) more pages?/.exec(title)?.[1] ?? 0) + 1;
    };
    async function attempt(words: string, worked: () => boolean) {
      tally[words] ??= { done: 0, step: [], shown: [] };
      const row = tally[words];
      const from = performance.now();
      const result = await say(words);
      row.step.push(Math.round(performance.now() - from));
      try {
        // Asked often, so the time is the action's and not the asking's.
        await pollUntil(async () => worked(), {
          intervalMs: 10,
          timeoutMs: 5_000,
          onTimeout: () => {
            throw new Error(`Never saw ${words}: ${pages()} tabs, ${frontProgram()} in front`);
          },
        });
        row.shown.push(Math.round(performance.now() - from));
        if (result.completed === 1) row.done += 1;
      } catch (error) {
        console.log(String(error));
      }
    }
    const notepadOpen = () => windows().some(({ program }) => program === "notepad.exe");
    await screen.run!(scope, [{ kind: "url", url }], { report: true });
    await seen("the page", () => frontProgram() === "msedge.exe");
    for (let index = 0; index < tries; index += 1) {
      const before = pages();
      await attempt("open a new tab", () => pages() === before + 1);
      await attempt("close the tab", () => pages() === before);
      // Closed each time, so every try is a launch, with the app's own loading in it.
      try {
        execFileSync("taskkill.exe", ["/F", "/IM", "notepad.exe"], { stdio: "ignore" });
      } catch {
        // None was running.
      }
      await seen("Notepad gone", () => !notepadOpen());
      await attempt("open Notepad", () => frontProgram() === "notepad.exe");
      // From another app, so the browser has to be brought back first.
      const behind = pages();
      await attempt("open up a new tab", () => pages() === behind + 1);
    }
    for (const [words, { done, step, shown }] of Object.entries(tally))
      console.log(
        `tries "${words}": ${done}/${step.length} done; step ms ${step.join(",")}; seen ms ${shown.join(",")}`,
      );
    for (const { done, step } of Object.values(tally))
      expect(done).toBeGreaterThanOrEqual(Math.floor(step.length * 0.9));
  }, 420_000);

  it("says Windows blocked the driver, and keeps doing the rest", async () => {
    expect(driverStarts).toBe(0);
    await expect(screen.observe(scope, "msedge", { front: true })).rejects.toThrow(
      SCREEN_DRIVER_BLOCKED_MESSAGE,
    );
    expect(driverStarts).toBeGreaterThan(0);
    await expect(say("open up a new tab")).resolves.toEqual({ completed: 1 });
  }, 60_000);
});
