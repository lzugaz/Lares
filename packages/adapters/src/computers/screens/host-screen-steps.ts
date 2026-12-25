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

export function hostScreenSteps(options: {
  front: HostScreenFront;
  apps: InstalledApps;
  /** Opens a page in the person's usual browser. */
  openPage: (url: string) => Promise<void>;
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

  async function open(app: InstalledApp, needsWindow: boolean, signal: AbortSignal) {
    // Opening an app needs no screen driver, so a missing one never stops it.
    const before = await front.windows(signal).catch((error) => {
      if (!(error instanceof HostScreenError)) throw error;
      return undefined;
    });
    const already = before && windowOf(before, app);
    if (already && front.focus) return front.focus(already, signal);
    await apps.start(app.launch);
    if (!needsWindow) return;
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
    let changed = false;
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
      for (const [index, step] of steps.entries()) {
        signal.throwIfAborted();
        try {
          if (step.kind === "open") {
            await open(found.get(step.app)!, report || index < steps.length - 1, signal);
          } else if (step.kind === "url") {
            const browser = step.browser ? found.get(step.browser) : undefined;
            const before = report
              ? await front.windows(signal).catch((error) => {
                  if (!(error instanceof HostScreenError)) throw error;
                  return [];
                })
              : [];
            if (browser?.openPage) await apps.start(browser.openPage, step.url);
            else await options.openPage(step.url);
            // Later steps are for the page, so its browser gets a moment to come forward.
            if (report || index < steps.length - 1)
              await settled(signal, report ? step.url : undefined, before);
          } else {
            const window = (await front.windows(signal)).find((open) => !open.minimized);
            if (!window)
              throw new HostScreenError(
                "No window is open. Open the one to use, then try again.",
                "no-window",
              );
            await front.perform(window, step, signal);
          }
        } catch (error) {
          if (!(error instanceof HostScreenError)) throw error;
          return hostScreenFailure(error, completed);
        }
        completed += 1;
      }
      if (!report) return { completed };
      const inFront = (await front.windows(signal)).find((open) => !open.minimized);
      return { completed, ...(inFront ? { front: inFront.app } : {}) };
    },
  };
}
