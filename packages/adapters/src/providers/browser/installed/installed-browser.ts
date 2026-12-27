import { createHash } from "node:crypto";
import { access, mkdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { BrowserDownload, PageBrowserResult } from "@lares/adapter-kit";
import { abortableDelay } from "@lares/core";
import { bestEffort, getLogger } from "@lares/logging";
import type {
  BrowserContext,
  Dialog,
  Download,
  LaunchOptions,
  Locator,
  Page,
  Request,
} from "playwright-core";
import type {
  HostBrowser,
  HostBrowserCommand,
  HostBrowserScope,
} from "../../../computers/host/host-browser.js";
import {
  BROWSER_NOT_STARTED,
  DOWNLOAD_FAILED,
  dialogClosedNote,
  dialogOpenNote,
  ENTER_NOT_TYPED,
  NO_BROWSER_INSTALLED,
  NO_OPTION,
  NOT_A_FIELD,
  newTabNote,
  PAGE_UNANSWERED,
  SAVED_VALUES_UNAVAILABLE,
  STALE_REF,
  UPLOAD_OUTSIDE,
} from "./installed-browser.prompt.js";
import { fieldKind, optionIndex, PAGE_TEXT } from "./installed-browser-page.js";
import {
  attempt,
  PurchaseCheck,
  purchaseRefusal,
  purchaseScript,
} from "./installed-browser-purchase.js";
import {
  paymentFramePrefixes,
  privateValues,
  renderPage,
  snapshotControls,
} from "./installed-browser-snapshot.js";

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Browsers a Windows, Mac or Linux computer has, in the order tried. */
const CHANNELS = ["chrome", "msedge"];
const NAVIGATE_TIMEOUT_MS = 20_000;
const ACTION_TIMEOUT_MS = 8_000;
const SNAPSHOT_TIMEOUT_MS = 8_000;
const SETTLE_MS = 2_500;
const QUIET_MS = 150;
const MAX_TABS = 8;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const REF = /^(?:f\d+)?e\d+$/;

type Act = Extract<HostBrowserCommand, { command: "act" }>;
type Step = Act["actions"][number];

/** A step the page cannot take as asked: nothing changed, and the result carries the page. */
class Settled extends Error {}

interface InstalledBrowserOptions {
  /** Where the bots' own browser profiles live. Never the person's own profile. */
  profiles: string;
  /** The computer image's page browser helper, which holds the purchase check. */
  helper: string;
  /** Tests run a given browser without a window. */
  launch?: Pick<LaunchOptions, "executablePath" | "headless" | "chromiumSandbox">;
}

/**
 * The Chrome or Edge already on this computer, in a visible window with a profile of the bot's
 * own, so the person can watch, sign in once, or finish a payment there. Playwright talks to it
 * over a pipe: no debugging port is opened for other programs to use.
 */
export function createInstalledBrowser(options: InstalledBrowserOptions): HostBrowser {
  const contexts = new Map<string, Promise<BrowserContext>>();
  const tabs = new Map<string, BotTabs>();
  let script: Promise<string> | undefined;

  const directoryOf = (profile: string) =>
    path.join(options.profiles, createHash("sha256").update(profile).digest("hex"));

  async function launch(profile: string): Promise<BrowserContext> {
    const { chromium } = await import("playwright-core");
    const directory = directoryOf(profile);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    for (const channel of options.launch?.executablePath ? [undefined] : CHANNELS) {
      try {
        const context = await chromium.launchPersistentContext(directory, {
          ...(channel ? { channel } : {}),
          headless: false,
          viewport: null,
          chromiumSandbox: true,
          acceptDownloads: true,
          // The app owns its own shutdown; Playwright would end the process instead.
          handleSIGHUP: false,
          handleSIGINT: false,
          handleSIGTERM: false,
          ...options.launch,
        });
        context.setDefaultTimeout(ACTION_TIMEOUT_MS);
        // The person may close the window at any time; the next call opens it again.
        context.once("close", () => {
          contexts.delete(profile);
          for (const [id, bot] of tabs) if (bot.context === context) tabs.delete(id);
        });
        return context;
      } catch (error) {
        // Playwright says so, by path, when this channel is not installed.
        if (channel && /is not found|is not supported on/i.test(errorMessage(error))) continue;
        getLogger().warn("host_browser.launch_failed", { channel, error });
        throw new Settled(BROWSER_NOT_STARTED);
      }
    }
    throw new Settled(NO_BROWSER_INSTALLED);
  }

  async function tabsOf(scope: HostBrowserScope): Promise<BotTabs> {
    let opening = contexts.get(scope.profile);
    if (!opening) {
      opening = launch(scope.profile);
      contexts.set(scope.profile, opening);
      opening.catch(() => contexts.delete(scope.profile));
    }
    const context = await opening;
    script ??= readFile(options.helper, "utf8").then(purchaseScript);
    const check = await script;
    const id = JSON.stringify([scope.profile, scope.session]);
    let bot = tabs.get(id);
    if (!bot) {
      bot = new BotTabs(context, check);
      tabs.set(id, bot);
    }
    return bot;
  }

  return {
    async run(scope, request) {
      // Nothing is bought in a browser that is not open, so a check never opens one.
      if (request.command === "purchase_check" && !contexts.has(scope.profile))
        return { ok: true, url: "", title: "", site: "", purchase: null };
      try {
        return await (await tabsOf(scope)).run(scope, request);
      } catch (error) {
        scope.signal.throwIfAborted();
        if (!(error instanceof Settled))
          getLogger().warn("host_browser.failed", { command: request.command, error });
        return {
          ok: false,
          uncertain: false,
          completed: 0,
          error: error instanceof Settled ? error.message : PAGE_UNANSWERED,
        };
      }
    },
    async forget(profile) {
      const open = contexts.get(profile);
      if (open) await attempt(open.then((context) => context.close()));
      await rm(directoryOf(profile), {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    },
    async close() {
      const open = [...contexts.values()];
      contexts.clear();
      tabs.clear();
      await Promise.allSettled(open.map(async (context) => (await context).close()));
    },
  };
}

/** One bot's tabs: the page it reads, and what that page did while a call ran. */
class BotTabs {
  private page: Page | undefined;
  private readonly pages: Page[] = [];
  private readonly requests = new Map<Page, Map<Request, number>>();
  private readonly dialogs = new Map<Page, Dialog>();
  private queue: Promise<unknown> = Promise.resolve();
  /** The call running now; the page is the person's between calls. */
  private call:
    | {
        scope: HostBrowserScope;
        downloads?: string;
        saved: Promise<BrowserDownload>[];
        notes: string[];
      }
    | undefined;

  constructor(
    readonly context: BrowserContext,
    private readonly script: string,
  ) {}

  /** One call at a time: two would act on the same page. */
  run(scope: HostBrowserScope, request: HostBrowserCommand): Promise<PageBrowserResult> {
    const result = this.queue.then(async () => {
      scope.signal.throwIfAborted();
      const call = {
        scope,
        downloads: "downloads" in request ? request.downloads : undefined,
        saved: [] as Promise<BrowserDownload>[],
        notes: [] as string[],
      };
      this.call = call;
      try {
        const answer = await this.answer(scope, request);
        const downloads = await Promise.all(call.saved);
        return {
          ...answer,
          ...(call.notes.length
            ? { note: [answer.note, ...call.notes].filter(Boolean).join(" ") }
            : {}),
          ...(downloads.length ? { downloads } : {}),
        };
      } finally {
        this.call = undefined;
      }
    });
    this.queue = attempt(result);
    return result;
  }

  private adopt(page: Page): void {
    if (this.pages.includes(page)) return;
    this.pages.push(page);
    const open = new Map<Request, number>();
    this.requests.set(page, open);
    page.on("request", (request) => {
      // A page that is left never reports its open requests as finished.
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) open.clear();
      if (["document", "fetch", "xhr"].includes(request.resourceType()))
        open.set(request, Date.now());
    });
    const settled = (request: Request) => void open.delete(request);
    page.on("requestfinished", settled);
    page.on("requestfailed", settled);
    page.on("dialog", (dialog) => this.onDialog(page, dialog));
    page.on("download", (download) => this.onDownload(download));
    page.on("popup", (popup) => {
      this.adopt(popup);
      this.page = popup;
      this.call?.notes.push(newTabNote(popup.url()));
    });
    page.once("close", () => {
      this.pages.splice(this.pages.indexOf(page), 1);
      this.requests.delete(page);
      this.dialogs.delete(page);
      if (this.page === page) this.page = this.pages.at(-1);
    });
    const extra = this.pages.find((tab) => tab !== page && tab !== this.page);
    if (extra && this.pages.length > MAX_TABS)
      void bestEffort("close a bot's extra tab", extra.close());
  }

  /** A dialog a bot's step opened is dismissed, which agrees to nothing; the person answers theirs. */
  private onDialog(page: Page, dialog: Dialog): void {
    if (this.call) {
      this.call.notes.push(dialogClosedNote(dialog.type(), dialog.message()));
      void bestEffort("dismiss a page dialog", dialog.dismiss());
      return;
    }
    this.dialogs.set(page, dialog);
    // Whoever answers it in the window lets the page run again.
    void attempt(page.evaluate("1")).then(() => this.dialogs.delete(page));
  }

  private onDownload(download: Download): void {
    const { call } = this;
    const name =
      path
        .basename(download.suggestedFilename().replaceAll("\\", "/"))
        .replace(/[<>:"|?*\p{Cc}]/gu, "_")
        .slice(-150) || "download";
    if (!call || call.downloads === undefined) {
      // The person's own download, made in the window between calls.
      void save(download, path.join(homedir(), "Downloads"), name).catch((error: unknown) =>
        getLogger().warn("host_browser.download_failed", { error }),
      );
      return;
    }
    const folder = path.resolve(call.scope.workspace, call.downloads);
    call.saved.push(
      (async (): Promise<BrowserDownload> => {
        try {
          if (!(await within(call.scope.workspace, folder)))
            throw new Error("outside the workspace");
          const saved = await save(download, folder, name);
          return {
            name: path.basename(saved),
            path: path.basename(saved),
            size: (await stat(saved)).size,
          };
        } catch (error) {
          getLogger().warn("host_browser.download_failed", { error });
          return { name, error: DOWNLOAD_FAILED };
        }
      })(),
    );
  }

  private async current(): Promise<Page> {
    if (!this.page || this.page.isClosed()) {
      // The window opens on an empty tab, which the first bot to use it takes.
      const spare = this.context
        .pages()
        .find((page) => page.url() === "about:blank" && !claimed.has(page));
      this.page = spare ?? (await this.context.newPage());
      claimed.add(this.page);
      this.adopt(this.page);
    }
    return this.page;
  }

  private async answer(
    scope: HostBrowserScope,
    request: HostBrowserCommand,
  ): Promise<PageBrowserResult> {
    const page = await this.current();
    const dialog = this.dialogs.get(page);
    if (dialog) {
      const open = { url: page.url(), title: "", dialog: dialog.type() };
      return request.command === "purchase_check"
        ? { ok: true, site: "", purchase: null, ...open }
        : {
            ok: false,
            uncertain: false,
            completed: 0,
            error: dialogOpenNote(dialog.type()),
            ...open,
          };
    }
    switch (request.command) {
      case "navigate":
        return this.navigate(page, request.url);
      case "snapshot":
        await this.settle(page);
        return { ok: true, ...(await this.read(page, request.query)) };
      case "purchase_check":
        return this.purchaseCheck(page, request.actions ?? []);
      case "act":
        return this.act(scope, request.actions);
    }
  }

  private async navigate(page: Page, url: string): Promise<PageBrowserResult> {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAVIGATE_TIMEOUT_MS });
    } catch (error) {
      const message = errorMessage(error);
      // A link to a file downloads it and leaves the page as it was.
      if (!/download is starting|ERR_ABORTED/i.test(message)) {
        const reason = /net::(ERR_[A-Z_]+)/.exec(message)?.[1];
        return {
          ok: false,
          uncertain: false,
          error: reason ? `The page could not be opened: ${reason}.` : PAGE_UNANSWERED,
        };
      }
      await abortableDelay(QUIET_MS, this.call?.scope.signal);
      return { ok: true, url: page.url(), title: await page.title() };
    }
    await this.settle(page);
    return { ok: true, ...(await this.read(page)) };
  }

  /** Whether the page waits for its own site: a poll open since before the step, or a tracker, never counts. */
  private waiting(page: Page, since = 0): boolean {
    const site = siteOf(page.url());
    return [...(this.requests.get(page) ?? [])].some(
      ([request, started]) => started >= since && siteOf(request.url()) === site,
    );
  }

  /** Waits until the page has loaded and its own requests are answered, but never for long. */
  private async settle(page: Page, since = 0): Promise<void> {
    const until = Date.now() + SETTLE_MS;
    await abortableDelay(QUIET_MS, this.call?.scope.signal);
    await attempt(page.waitForLoadState("load", { timeout: Math.max(1, until - Date.now()) }));
    let quiet = Date.now();
    while (Date.now() < until && Date.now() - quiet < QUIET_MS) {
      if (this.waiting(page, since)) quiet = Date.now();
      await abortableDelay(50, this.call?.scope.signal);
      this.call?.scope.signal.throwIfAborted();
    }
  }

  private async read(page: Page, query?: string) {
    const before = await privateValues(page);
    const snapshot = await page.ariaSnapshot({
      mode: "ai",
      boxes: true,
      timeout: SNAPSHOT_TIMEOUT_MS,
    });
    // Read again: the person may be typing in the window as the bot looks.
    const after = await privateValues(page);
    const hidden = before && after ? new Set([...before, ...after]) : null;
    const controls = snapshotControls(snapshot, {
      values: hidden,
      frames: await paymentFramePrefixes(page, snapshot),
    });
    const text = await page.evaluate<string>(PAGE_TEXT);
    return {
      url: page.url(),
      title: (await page.title()).slice(0, 200),
      ...renderPage(controls, text.replace(/\n{3,}/g, "\n\n"), query?.trim()),
      ...(this.waiting(page) ? { loading: true } : {}),
    };
  }

  private async buying(page: Page, element: Locator) {
    await attempt(element.scrollIntoViewIfNeeded());
    return new PurchaseCheck(page, this.script).click(await element.boundingBox());
  }

  private async purchaseCheck(
    page: Page,
    actions: Array<{ kind: string; ref?: string }>,
  ): Promise<PageBrowserResult> {
    const steps: number[] = [];
    let found: Awaited<ReturnType<PurchaseCheck["click"]>> = null;
    for (const [index, step] of actions.entries()) {
      if (step.kind !== "click") continue;
      // A stale ref presses nothing: the step itself is refused.
      const element = await this.element(page, step.ref ?? "").catch((error: unknown) => {
        if (error instanceof Settled) return null;
        throw error;
      });
      const buying = element && (await this.buying(page, element));
      if (!buying) continue;
      steps.push(index);
      found ??= buying;
    }
    return {
      ok: true,
      url: page.url(),
      title: "",
      site: host(page),
      purchase: found && { ...found, steps },
    };
  }

  private async element(page: Page, ref: string): Promise<Locator> {
    if (!REF.test(ref)) throw new Settled(STALE_REF);
    const element = page.getByRef(ref);
    if ((await element.count()) !== 1) throw new Settled(STALE_REF);
    return element;
  }

  private async act(scope: HostBrowserScope, actions: Step[]): Promise<PageBrowserResult> {
    let completed = 0;
    const since = Date.now();
    let failed: { error: string; uncertain: boolean } | undefined;
    for (const step of actions) {
      scope.signal.throwIfAborted();
      try {
        // Read each time: an earlier step may have opened a tab.
        await this.step(scope, await this.current(), step);
        completed += 1;
      } catch (error) {
        scope.signal.throwIfAborted();
        failed =
          error instanceof Settled
            ? { error: error.message, uncertain: false }
            : { error: PAGE_UNANSWERED, uncertain: true };
        if (!(error instanceof Settled)) getLogger().warn("host_browser.step_failed", { error });
        break;
      }
    }
    const page = await this.current();
    // A step refused before anything was pressed left the page as it was.
    if (completed || failed?.uncertain) await this.settle(page, since);
    // The page may have opened a tab only once its requests were answered.
    const shown = await this.read(await this.current()).catch(() => ({
      url: page.url(),
      title: "",
    }));
    return { ok: !failed, completed, ...shown, ...failed };
  }

  private async step(scope: HostBrowserScope, page: Page, step: Step): Promise<void> {
    if (step.kind === "saved") throw new Settled(SAVED_VALUES_UNAVAILABLE);
    const element = await this.element(page, step.ref);
    const { signal } = scope;
    if (step.kind === "click") {
      const refused = purchaseRefusal(step, host(page), await this.buying(page, element));
      if (refused) throw new Settled(refused);
      try {
        await element.click({ signal });
      } catch (error) {
        const message = errorMessage(error);
        // Playwright logs the click just before it makes it; until then nothing was pressed.
        if (signal.aborted || /performing click action/.test(message)) throw error;
        throw new Settled(
          /intercepts pointer events/.test(message)
            ? "Something else on the page covers that element. Close it first, using this snapshot."
            : "That element is hidden, disabled or moving, so nothing was clicked. Pick another from this snapshot.",
        );
      }
      return;
    }
    if (step.kind === "upload") {
      const files = await uploads(scope.workspace, step.paths, step.roots);
      await element.setInputFiles(files, { signal });
      return;
    }
    const field = await element.evaluate(fieldKind);
    if (field === "select") {
      const index = await element.evaluate(optionIndex, step.text.trim());
      if (index < 0) throw new Settled(NO_OPTION);
      await element.selectOption({ index }, { signal });
      return;
    }
    if (!field) throw new Settled(NOT_A_FIELD);
    // Enter could submit a payment nobody approved, so a one-line field never gets one.
    if (field === "line" && /[\r\n]/.test(step.text)) throw new Settled(ENTER_NOT_TYPED);
    if (step.kind === "fill" || /[\r\n]/.test(step.text)) {
      await element.fill(step.text, { signal });
      return;
    }
    await element.fill("", { signal });
    await element.pressSequentially(step.text, { delay: 15, signal, timeout: 30_000 });
  }
}

/** Tabs a bot already has, so two bots never take the same empty one. */
const claimed = new WeakSet<Page>();

function siteOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.split(".").slice(-2).join(".") : "";
}

function host(page: Page): string {
  return URL.canParse(page.url()) ? new URL(page.url()).host : "";
}

/** Whether a path is inside a folder once links are followed, for one that may not exist yet. */
async function within(root: string, target: string): Promise<boolean> {
  const [home, relative] = [await realpath(root), path.relative(root, target)];
  if (relative.startsWith("..") || path.isAbsolute(relative)) return false;
  await mkdir(target, { recursive: true });
  const real = await realpath(target);
  return real === path.join(home, relative);
}

async function save(download: Download, folder: string, name: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const { name: stem, ext } = path.parse(name);
  for (let copy = 0; ; copy += 1) {
    const target = path.join(folder, copy ? `${stem} (${copy})${ext}` : name);
    const taken = await access(target).then(
      () => true,
      () => false,
    );
    if (taken) continue;
    await download.saveAs(target);
    return target;
  }
}

async function uploads(workspace: string, paths: string[], roots?: string[]): Promise<string[]> {
  const home = await realpath(workspace);
  const allowed = (roots ?? [""]).map((root) => path.resolve(home, root));
  let total = 0;
  const files: string[] = [];
  for (const wanted of paths) {
    const file = await attempt(realpath(path.resolve(home, wanted)));
    const info = file && (await attempt(stat(file)));
    const inside = allowed.some((root) => {
      const relative = file && path.relative(root, file);
      return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
    });
    if (!file || !inside || !info || !info.isFile()) throw new Settled(UPLOAD_OUTSIDE);
    total += info.size;
    files.push(file);
  }
  if (total > MAX_UPLOAD_BYTES) throw new Settled("Upload files are larger than 100 MB in total.");
  return files;
}
