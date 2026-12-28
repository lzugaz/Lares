import { pollUntil } from "@lares/core/retry";
import type {
  HostScreen,
  HostScreenRunResult,
  HostScreenScope,
  HostScreenStep,
} from "./host-screen.js";
import { HostScreenError, hostScreenFailure } from "./host-screen.js";
import type { InstalledApp, InstalledApps } from "./installed-apps.js";
import { findInstalledApp } from "./installed-apps.js";

/** One open window another app owns. */
export interface FrontWindow {
  id: string;
  app: string;
  title?: string;
  /** Lower-case names to compare with an installed app's own. */
  programs: string[];
  /** Open but out of sight: it can be brought back, but nothing goes to it by itself. */
  minimized?: boolean;
}

export type FrontStep = Exclude<HostScreenStep, { kind: "open" | "url" }>;

/** What a screen driver can do in front of the person, rather than behind their back. */
export interface HostScreenFront {
  /** Front to back, with this app's own left out. */
  windows(signal: AbortSignal): Promise<FrontWindow[]>;
  /** Brings a window forward. Absent where opening an app again does just that, as on a Mac. */
  focus?(window: FrontWindow, signal: AbortSignal): Promise<void>;
  /** Sends one step to a window. */
  perform(window: FrontWindow, step: FrontStep, signal: AbortSignal): Promise<void>;
  /** Titles are read as they are now, so a step that changed nothing can be told. */
  verifies?: boolean;
  /** Whether the keyboard is in the browser's address box. Absent where that cannot be told. */
  atAddressBar?(): boolean;
}

const BROWSER =
  /^(?:(?:google )?chrome|chromium|msedge|microsoft edge|firefox|brave|opera|vivaldi|arc|safari|zen)\b/i;
const OPEN_WAIT_MS = 10_000;
/** How long an app whose windows cannot be told apart gets to come forward. */
const UNKNOWN_WINDOW_WAIT_MS = 2_000;
const LOOK_AGAIN_MS = 60;
/** How long a page that is about to be read gets to load, and how often its title must hold. */
const PAGE_WAIT_MS = 6_000;
const STEADY_LOOKS = 4;
/** A browser that was closed starts from nothing. */
const BROWSER_WAIT_MS = 10_000;
const EFFECT_WAIT_MS = 1_500;
const ADDRESS_WAIT_MS = 1_000;
/** A tab showing Lares itself, which a page must never replace. */
const OWN_TAB = /^Lares(?:$|\s+[-–—])/;
/** An empty tab's title, which the tab beside it or after it carries too. */
const BLANK_TAB =
  /^(?:new tab|new inprivate|new private|private browsing|start page|speed dial|mozilla firefox)\b/i;

type KeyStep = Extract<HostScreenStep, { kind: "key" }>;

export function hostScreenSteps(options: {
  front: HostScreenFront;
  apps: InstalledApps;
  /** Opens a page in the person's usual browser. */
  openPage: (url: string) => Promise<void>;
  /** Starts the person's usual browser with nothing to show; absent where a page stands in. */
  openBrowser?: () => Promise<void>;
}): Required<Pick<HostScreen, "apps" | "run">> & {
  /** The program an installed app's window belongs to, or the name as given. */
  programOf(name: string, signal: AbortSignal): Promise<string>;
} {
  const { front, apps } = options;

  function windowOf(windows: FrontWindow[], app: InstalledApp) {
    return windows.find((window) =>
      app.programs.length
        ? window.programs.some((program) => app.programs.includes(program))
        : // Store apps share one window host, so only the title names them.
          window.title === app.name || window.title?.endsWith(` - ${app.name}`),
    );
  }

  /** True when the app had no window before, so what opens is new. */
  async function open(app: InstalledApp, signal: AbortSignal) {
    // Opening an app needs no screen driver, so a missing one never stops it.
    const before = await front.windows(signal).catch((error) => {
      if (!(error instanceof HostScreenError)) throw error;
      return undefined;
    });
    const already = before && windowOf(before, app);
    if (already && front.focus) {
      await front.focus(already, signal);
      return false;
    }
    await apps.start(app.launch);
    const fresh = before !== undefined && !already;
    const known = app.programs.length > 0;
    await pollUntil(
      async () => {
        const windows = await front.windows(signal);
        if (known) {
          const opened = windowOf(windows, app);
          if (!opened) return false;
          const inFront = windows.find((open) => !open.minimized)?.id === opened.id;
          if (inFront) return true;
          await front.focus?.(opened, signal);
          return front.focus !== undefined;
        }
        return windows[0] !== undefined && windows[0].id !== before?.[0]?.id;
      },
      {
        intervalMs: LOOK_AGAIN_MS,
        timeoutMs: known ? OPEN_WAIT_MS : UNKNOWN_WINDOW_WAIT_MS,
        signal,
        onTimeout: () => {
          if (!known) return true;
          throw new HostScreenError(`${app.name} did not open a window in time.`, "not-opened");
        },
      },
    );
    return fresh;
  }

  const isBrowser = (window: FrontWindow) => BROWSER.test(window.app);
  const shownWindows = async (signal: AbortSignal) =>
    (await front.windows(signal)).filter((window) => !window.minimized);

  async function bringForward(window: FrontWindow, signal: AbortSignal) {
    if (front.focus) return front.focus(window, signal);
    // Where opening an app again brings it forward, that is how.
    const app = (await apps.list()).find((app) =>
      app.programs.some((program) => window.programs.includes(program)),
    );
    if (app) await apps.start(app.launch);
    await pollUntil(async () => (await shownWindows(signal))[0]?.id === window.id, {
      intervalMs: LOOK_AGAIN_MS,
      timeoutMs: UNKNOWN_WINDOW_WAIT_MS,
      signal,
      onTimeout: () => {
        throw new HostScreenError(`${window.app} did not come to the front.`, "not-front");
      },
    });
  }

  async function newBrowser(signal: AbortSignal) {
    await (options.openBrowser?.() ?? options.openPage("https://www.google.com/"));
    await pollUntil(async () => (await shownWindows(signal)).some(isBrowser), {
      intervalMs: LOOK_AGAIN_MS,
      timeoutMs: BROWSER_WAIT_MS,
      signal,
      onTimeout: () => {
        throw new HostScreenError("The browser did not open a window in time.", "not-opened");
      },
    });
  }

  /** A tab command goes to the browser used last, and to nothing else. */
  async function onTab(step: KeyStep, signal: AbortSignal) {
    const windows = await front.windows(signal);
    const shown = windows.filter((window) => !window.minimized);
    const target = shown.find(isBrowser) ?? windows.find(isBrowser);
    if (!target) {
      if (step.inBrowser === "open") {
        await newBrowser(signal);
        return true;
      }
      throw new HostScreenError("No browser is open.", "no-browser");
    }
    if (target.id !== shown[0]?.id) await bringForward(target, signal);
    /** What a tab command changes: the window in front, its title, or how many there are. */
    const sight = async () => {
      const windows = await shownWindows(signal);
      return `${windows[0]?.id} ${windows.length} ${windows[0]?.title}`;
    };
    // A reload can leave all of that as it was, as can moving between two empty tabs.
    // Without a title there is nothing to tell by.
    const tells =
      front.verifies &&
      step.key !== "r" &&
      Boolean(target.title) &&
      !BLANK_TAB.test(target.title ?? "");
    const before = tells ? await sight() : "";
    await front.perform(target, step, signal);
    if (!tells) return false;
    await pollUntil(async () => (await sight()) !== before, {
      intervalMs: LOOK_AGAIN_MS,
      timeoutMs: EFFECT_WAIT_MS,
      signal,
      onTimeout: () => {
        throw new HostScreenError("Nothing changed in the browser.", "no-effect");
      },
    });
    return true;
  }

  /**
   * Goes to a page in the browser tab in use. False where there is no such tab to use, or nothing
   * to tell the address box by, and the page then opens as a new one.
   */
  async function replaceTab(
    step: Extract<HostScreenStep, { kind: "url" }>,
    browser: InstalledApp | undefined,
    signal: AbortSignal,
  ) {
    const atAddressBar = front.atAddressBar;
    if (!atAddressBar) return false;
    const windows = await front.windows(signal);
    const usable = windows.filter(
      (window) =>
        isBrowser(window) &&
        (!browser || window.programs.some((program) => browser.programs.includes(program))),
    );
    const target = usable.find((window) => !window.minimized) ?? usable[0];
    if (!target || OWN_TAB.test(target.title ?? "")) return false;
    await bringForward(target, signal);
    const press = (key: string, modifiers?: ("ctrl" | "cmd")[]) =>
      front.perform(target, { kind: "key", key, ...(modifiers ? { modifiers } : {}) }, signal);
    await press("l", ["ctrl"]);
    await pollUntil(async () => atAddressBar(), {
      intervalMs: LOOK_AGAIN_MS / 3,
      timeoutMs: ADDRESS_WAIT_MS,
      signal,
      onTimeout: () => {
        throw new HostScreenError("The browser's address bar could not be reached.", "no-effect");
      },
    });
    const before = await front.windows(signal);
    await front.perform(target, { kind: "type", text: step.url }, signal);
    // Drops what the browser suggests after the address, so it goes where it says.
    await press("delete");
    await press("return");
    await arrived(step.url, signal, step.url, before);
    return true;
  }

  /** Fails unless the page came: something in front changed, or a window there names its site. */
  async function arrived(
    url: string,
    signal: AbortSignal,
    page: string | undefined,
    before: readonly FrontWindow[],
  ) {
    if (await settled(signal, page, before)) return;
    // Already on that page, its title stays as it was.
    const site = new URL(url).hostname.replace(/^www\./, "").split(".")[0]!;
    const now = (await shownWindows(signal))[0]?.title?.toLowerCase() ?? "";
    if (!now.includes(site)) throw new HostScreenError("The page did not open.", "no-effect");
  }

  /** Waits for what was opened to come forward, and with `page` for that page to have loaded. */
  async function settled(signal: AbortSignal, page?: string, before: readonly FrontWindow[] = []) {
    const was = new Map(before.map((window) => [window.id, window.title]));
    const host = page && new URL(page).hostname.replace(/^www\./, "");
    // Until a page says what it is called, browsers show its address or that nothing is there.
    const loading = (title: string) =>
      host !== undefined && (title.includes(`${host}/`) || /^(?:new tab|untitled)\b/i.test(title));
    let raised = false;
    const inFrontNow = async () => {
      const windows = (await front.windows(signal)).filter((open) => !open.minimized);
      let window = windows[0];
      // The system may leave the browser it opened a page in behind other windows.
      const opened = windows.find(
        (open) =>
          BROWSER.test(open.app) &&
          (!was.has(open.id) || (was.get(open.id) ?? "") !== (open.title ?? "")),
      );
      if (page && before.length && opened && opened !== window && !raised && front.focus) {
        raised = true;
        await front.focus(opened, signal);
        window = opened;
      }
      return { key: `${window?.id} ${window?.title}`, title: window?.title ?? "" };
    };
    let last = await inFrontNow();
    // It may have changed before the first look here.
    const first = before.find((window) => !window.minimized);
    let changed = first !== undefined && `${first.id} ${first.title}` !== last.key;
    let steady = 0;
    await pollUntil(
      async () => {
        const now = await inFrontNow();
        const same = now.key === last.key;
        steady = same ? steady + 1 : 0;
        changed ||= !same;
        last = now;
        // A page's title changes more than once while it loads.
        return changed && (!page || (steady >= STEADY_LOOKS && !loading(now.title)));
      },
      {
        intervalMs: 100,
        timeoutMs: page ? PAGE_WAIT_MS : UNKNOWN_WINDOW_WAIT_MS,
        signal,
        onTimeout: () => true,
      },
    );
    return changed;
  }

  return {
    async apps({ signal }) {
      const [installed, windows] = await Promise.all([apps.list(), front.windows(signal)]);
      return {
        installed: [...new Set(installed.map((app) => app.name))],
        windows: windows.map(({ app, title }) => ({ app, ...(title ? { title } : {}) })),
      };
    },
    async programOf(name, signal) {
      const windows = await front.windows(signal);
      const wanted = name.trim().toLowerCase();
      if (windows.some((window) => window.app.toLowerCase() === wanted)) return name;
      const app = findInstalledApp(await apps.list(), name);
      return (app && windowOf(windows, app)?.app) ?? name;
    },
    async run(scope: HostScreenScope, steps, runOptions): Promise<HostScreenRunResult> {
      const report = runOptions?.report === true;
      const { signal } = scope;
      // Every app is found before anything runs, so a wrong name never leaves work half done.
      const named = steps.flatMap((step) =>
        step.kind === "open"
          ? [step.app]
          : step.kind === "url" && step.browser
            ? [step.browser]
            : [],
      );
      const found = new Map<string, InstalledApp>();
      if (named.length) {
        const look = async (again: boolean) => {
          const installed = await apps.list(again);
          return named.filter((name) => {
            const app = findInstalledApp(installed, name);
            if (app) found.set(name, app);
            return !app;
          });
        };
        let missing = await look(false);
        // It may have been installed since the list was read.
        if (missing.length) missing = await look(true);
        if (missing.length) return { completed: 0, missing: [...new Set(missing)] };
      }
      let completed = 0;
      /** A browser the step before started from nothing, with its own new tab. */
      let started = false;
      /** Whether nothing says the latest step did anything. */
      let unchecked = false;
      for (const [index, step] of steps.entries()) {
        signal.throwIfAborted();
        const startedBrowser = started;
        started = false;
        let checked = true;
        try {
          if (step.kind === "open") {
            const app = found.get(step.app)!;
            const fresh = await open(app, signal);
            started = fresh && BROWSER.test(app.name);
          } else if (step.kind === "key" && step.inBrowser) {
            if (step.inBrowser !== "open" || !startedBrowser) checked = await onTab(step, signal);
          } else if (step.kind === "url") {
            const browser = step.browser ? found.get(step.browser) : undefined;
            if (!(step.currentTab && (await replaceTab(step, browser, signal)))) {
              const before = await front.windows(signal).catch((error) => {
                if (!(error instanceof HostScreenError)) throw error;
                return undefined;
              });
              if (browser?.openPage) await apps.start(browser.openPage, step.url);
              else await options.openPage(step.url);
              // Done means the page is there. Where windows cannot be read, nothing is claimed.
              if (before) await arrived(step.url, signal, report ? step.url : undefined, before);
              else checked = false;
            }
          } else {
            const window = (await front.windows(signal)).find((open) => !open.minimized);
            if (!window)
              throw new HostScreenError(
                "No window is open. Open the one to use, then try again.",
                "no-window",
              );
            await front.perform(window, step, signal);
            checked = step.kind === "window";
          }
        } catch (error) {
          if (!(error instanceof HostScreenError)) throw error;
          return hostScreenFailure(error, completed);
        }
        completed += 1;
        unchecked = !checked;
      }
      const done = { completed, ...(unchecked ? { unchecked } : {}) };
      if (!report) return done;
      const inFront = (await front.windows(signal)).find((open) => !open.minimized);
      return { ...done, ...(inFront ? { front: inFront.app } : {}) };
    },
  };
}
