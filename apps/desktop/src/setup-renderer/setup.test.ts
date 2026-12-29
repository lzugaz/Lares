// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DesktopDockerSetupState,
  DesktopLocalStackState,
  DesktopReachability,
  DesktopSetup,
  DesktopSetupState,
  LaresSetup,
} from "@lares/contracts";
import type { Deferred } from "@lares/core/test-async";
import { deferred } from "@lares/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ES_MESSAGES } from "../main/locales/es.js";
import { HE_MESSAGES } from "../main/locales/he.js";
import { PL_MESSAGES } from "../main/locales/pl.js";

type DesktopSetupResult = Awaited<ReturnType<LaresSetup["save"]>>;

const DEFAULT_LOCAL_URL = "http://127.0.0.1:6130";
const ENGLISH: LaresSetup["locale"] = { lang: "en", dir: "ltr", messages: {} };

// The jsdom environment replaces the global URL, so resolve the sibling files via Node's.
const srcDir = path.dirname(fileURLToPath(import.meta.url));
const setupBody = readFileSync(path.join(srcDir, "setup.html"), "utf8").match(
  /<body>([\s\S]*)<\/body>/,
)?.[1];
const setupScript = readFileSync(path.join(srcDir, "setup.js"), "utf8");

function stackState(phase: DesktopLocalStackState["phase"]): DesktopLocalStackState {
  return { phase, message: null, output: [], layerBytes: {}, layerTotals: {}, imageTag: "v0.0.0" };
}

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`setup.html is missing #${id}`);
  return node as T;
}

/** Pumps the microtask queue so the script's await chains advance without timers. */
async function flush(ticks = 30): Promise<void> {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

function selectMode(mode: "new" | "existing"): void {
  const input = document.querySelector<HTMLInputElement>(`input[name="mode"][value="${mode}"]`);
  if (input === null) throw new Error(`setup.html is missing the ${mode} mode input`);
  input.checked = true;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function submitForm(): void {
  element<HTMLFormElement>("setup").dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}

interface Harness {
  /** The oldest pending `test` call's deferred, for settling one check by handle. */
  nextCheck: () => Deferred<DesktopReachability>;
  /** Resolves the oldest pending `test` call, in call order. */
  resolveCheck: (result: DesktopReachability) => void;
  /** What every `stack.start` call this mount receives resolves with. */
  startResult: Deferred<DesktopLocalStackState>;
  starts: () => number;
  links: string[];
  restarts: () => number;
  /** Docker setup calls the page made, and a way to push where the setup stands. */
  dockerCalls: string[];
  pushDockerState: (phase: DesktopDockerSetupState["phase"], message?: string) => void;
  /** Resolves the oldest pending `state` call, in call order. */
  resolveAppState: (saved: DesktopSetup | null) => void;
  /** Resolves the oldest pending `stack.state` call, in call order. */
  resolveStackState: (state: DesktopLocalStackState) => void;
  /** Rejects the oldest pending `stack.state` call. */
  rejectStackState: (reason: unknown) => void;
  /** Delivers a pushed stack state the way the `desktop.setup.stack.changed` push does. */
  pushStackState: (state: DesktopLocalStackState) => void;
  saves: DesktopSetup[];
  /** Resolves the oldest pending `save` call, in call order. */
  resolveSave: (result: DesktopSetupResult) => void;
}

function mount(
  saved: DesktopSetup | null,
  locale = ENGLISH,
  platform = "linux",
  dockerPhase: DesktopDockerSetupState["phase"] = "unavailable",
): Harness {
  const dockerState = (
    phase: DesktopDockerSetupState["phase"],
    message: string | null = null,
  ): DesktopDockerSetupState => ({ phase, message, done: 0, total: 0 });
  const dockerCalls: string[] = [];
  let dockerListener: (state: DesktopDockerSetupState) => void = () => undefined;
  document.body.innerHTML = setupBody ?? "";
  const checkCalls: Array<Deferred<DesktopReachability>> = [];
  const startResult = deferred<DesktopLocalStackState>();
  const stateCalls: Array<Deferred<DesktopSetupState>> = [];
  const stackStateCalls: Array<Deferred<DesktopLocalStackState>> = [];
  const pushListeners: Array<(state: DesktopLocalStackState) => void> = [];
  const saves: DesktopSetup[] = [];
  const saveCalls: Array<Deferred<DesktopSetupResult>> = [];
  const links: string[] = [];
  let starts = 0;
  let restarts = 0;

  const bridge: LaresSetup = {
    platform,
    thisComputer: true,
    locale,
    state: () => {
      const call = deferred<DesktopSetupState>();
      stateCalls.push(call);
      return call.promise;
    },
    test: () => {
      const call = deferred<DesktopReachability>();
      checkCalls.push(call);
      return call.promise;
    },
    save: (setup) => {
      saves.push(setup);
      const call = deferred<DesktopSetupResult>();
      saveCalls.push(call);
      return call.promise;
    },
    quit: () => Promise.resolve(),
    openLink: (link) => {
      links.push(link);
      return Promise.resolve();
    },
    docker: {
      state: async () => dockerState(dockerPhase),
      start: async () => {
        dockerCalls.push("start");
        return dockerState("downloading");
      },
      cancel: async () => {
        dockerCalls.push("cancel");
      },
      onChange: (listener) => {
        dockerListener = listener;
      },
    },
    stack: {
      state: () => {
        const call = deferred<DesktopLocalStackState>();
        stackStateCalls.push(call);
        return call.promise;
      },
      start: () => {
        starts += 1;
        return startResult.promise;
      },
      restartDocker: () => {
        restarts += 1;
        return startResult.promise;
      },
      onChange: (listener) => {
        pushListeners.push(listener);
      },
    },
  };
  (window as { laresSetup?: LaresSetup }).laresSetup = bridge;
  // Run the plain script the same way setup.html's script tag does.
  new Function(setupScript)();

  const initState = stateCalls.shift();
  initState?.resolve({ defaultLocalUrl: DEFAULT_LOCAL_URL, saved });
  return {
    nextCheck: () => {
      const call = checkCalls.shift();
      if (call === undefined) throw new Error("no connection check is pending");
      return call;
    },
    resolveCheck: (result) => checkCalls.shift()?.resolve(result),
    startResult,
    starts: () => starts,
    restarts: () => restarts,
    links,
    dockerCalls,
    pushDockerState: (phase, message) => dockerListener(dockerState(phase, message)),
    resolveAppState: (next) =>
      stateCalls.shift()?.resolve({ defaultLocalUrl: DEFAULT_LOCAL_URL, saved: next }),
    resolveStackState: (state) => stackStateCalls.shift()?.resolve(state),
    rejectStackState: (reason) => stackStateCalls.shift()?.reject(reason),
    pushStackState: (state) => {
      for (const listener of pushListeners) listener(state);
    },
    saves,
    resolveSave: (result) => saveCalls.shift()?.resolve(result),
  };
}

/** Loads the page and lets init settle on an idle stack. */
async function boot(
  saved: DesktopSetup | null,
  locale = ENGLISH,
  platform = "linux",
  dockerPhase?: DesktopDockerSetupState["phase"],
): Promise<Harness> {
  const ui = mount(saved, locale, platform, dockerPhase);
  await flush(); // init reaches its stack.state call only after its state await resumes
  ui.resolveStackState(stackState("idle"));
  await flush();
  expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
  return ui;
}

/** A first launch on a Mac starts setting up at once; init has called `stack.start` by now. */
async function bootMac(saved: DesktopSetup | null = null): Promise<Harness> {
  const ui = mount(saved, ENGLISH, "darwin");
  await flush();
  ui.resolveStackState(stackState("idle"));
  await flush();
  return ui;
}

describe("setup", () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    document.body.innerHTML = "";
    delete (window as { laresSetup?: LaresSetup }).laresSetup;
  });

  it.each([
    ["server-url", { ok: true, url: "https://one.example" }, "ok"],
    ["server-headers", { ok: true, url: "https://one.example" }, "ok"],
    ["server-url", { ok: false, error: "Server did not answer." }, "error"],
    ["server-headers", { ok: false, error: "Server did not answer." }, "error"],
  ] as const)("clears a completed check after editing %s (%s)", async (id, result, tone) => {
    const ui = await boot({ mode: "existing", serverUrl: "https://one.example" });
    const check = element<HTMLButtonElement>("check");
    check.click();
    ui.resolveCheck(result);
    await flush();

    const status = element("status");
    expect(status.textContent).not.toBe("");
    expect(status.getAttribute("data-tone")).toBe(tone);
    const field = element<HTMLInputElement | HTMLTextAreaElement>(id);
    field.value = id === "server-url" ? "https://two.example" : "X-Example: sample";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(status.textContent).toBe("");
    expect(status.hasAttribute("data-tone")).toBe(false);
    expect(check.disabled).toBe(false);

    check.click();
    ui.resolveCheck({ ok: true, url: "https://two.example" });
    await flush();
    expect(status.textContent).toBe("Lares answered at https://two.example.");
  });

  it("does not clear an unrelated save error when an address is edited", async () => {
    const ui = await boot({ mode: "existing", serverUrl: "https://one.example" });
    submitForm();
    ui.resolveSave({ ok: false, error: "Could not save that address." });
    await flush();

    const field = element<HTMLInputElement>("server-url");
    field.value = "https://two.example";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    expect(element("status").textContent).toBe("Could not save that address.");
  });

  it("keeps an address edited while the connection check is pending", async () => {
    const ui = await boot({ mode: "existing", serverUrl: "https://one.example" });
    element<HTMLButtonElement>("check").click();
    await flush();
    expect(element("status").textContent).toBe("Checking…");

    element<HTMLInputElement>("server-url").value = "https://two.example";
    element<HTMLInputElement>("server-url").dispatchEvent(new Event("input"));
    ui.resolveCheck({ ok: true, url: "https://normalized.example" });
    await flush();

    expect(element<HTMLInputElement>("server-url").value).toBe("https://two.example");
    expect(element("status").textContent).toBe("");
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
    expect(element<HTMLButtonElement>("check").disabled).toBe(false);
  });

  it("keeps a newer check busy when a stale check settles after it starts", async () => {
    const ui = await boot(null);
    selectMode("existing");
    await flush();
    const field = element<HTMLInputElement>("server-url");
    field.value = "one.example";
    element<HTMLButtonElement>("check").click();
    const staleCheck = ui.nextCheck();
    await flush();

    field.value = "two.example";
    field.dispatchEvent(new Event("input"));
    await flush();
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);

    element<HTMLButtonElement>("check").click();
    const currentCheck = ui.nextCheck();
    await flush();
    expect(element<HTMLButtonElement>("check").disabled).toBe(true);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(true);
    expect(element("status").textContent).toBe("Checking…");

    // The retired check settles last; its stale success must not touch the newer check's state.
    staleCheck.resolve({ ok: true, url: "https://one.example" });
    await flush();
    expect(field.value).toBe("two.example");
    expect(element("status").textContent).toBe("Checking…");
    expect(element<HTMLButtonElement>("check").disabled).toBe(true);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(true);

    currentCheck.resolve({ ok: true, url: "https://two.example" });
    await flush();
    expect(field.value).toBe("https://two.example");
    expect(element("status").textContent).toBe("Lares answered at https://two.example.");
    expect(element("status").getAttribute("data-tone")).toBe("ok");
    expect(element<HTMLButtonElement>("check").disabled).toBe(false);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
  });

  it("ignores a start that finishes after leaving This computer", async () => {
    const ui = await boot(null);
    selectMode("new");
    submitForm();
    await flush();
    expect(element<HTMLButtonElement>("continue").disabled).toBe(true);

    selectMode("existing");
    await flush();
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);

    ui.startResult.resolve(stackState("starting"));
    await flush();
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
    expect(element("stack").hidden).toBe(true);
    expect(element("stack-phase").textContent).toBe("");
  });

  it("stays silent when a start fails after leaving This computer", async () => {
    const ui = await boot(null);
    selectMode("new");
    submitForm();
    await flush();
    selectMode("existing");
    await flush();

    ui.startResult.reject(new Error("renderer closed"));
    await flush();

    expect(element("status").textContent).toBe("");
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
  });

  it("re-attaches to the running stack after returning to This computer", async () => {
    const ui = await boot(null);
    selectMode("new");
    submitForm();
    await flush();
    selectMode("existing");
    await flush();
    ui.startResult.resolve(stackState("starting"));
    await flush();

    selectMode("new");
    await flush();
    ui.pushStackState(stackState("pulling"));
    await flush();
    ui.resolveStackState(stackState("pulling"));
    await flush();

    expect(element("stack").hidden).toBe(false);
    expect(element("stack-phase").textContent).toBe("Downloading Lares…");
  });

  it("locks the address while it is being saved and unlocks it when the save fails", async () => {
    const ui = await boot(null);
    selectMode("existing");
    await flush();
    const field = element<HTMLInputElement>("server-url");
    field.value = "https://one.example";
    submitForm();
    await flush();

    expect(ui.saves).toEqual([{ mode: "existing", serverUrl: "https://one.example", headers: {} }]);
    expect(field.disabled).toBe(true);
    // Headers saved with this address must not change while the save is pending.
    expect(element<HTMLTextAreaElement>("server-headers").disabled).toBe(true);

    ui.resolveSave({ ok: false, error: "Server did not answer." });
    await flush();
    expect(field.disabled).toBe(false);
    expect(element<HTMLTextAreaElement>("server-headers").disabled).toBe(false);
    expect(element("status").textContent).toBe("Server did not answer.");
  });

  it("gives the address its focus back when a save started from it fails", async () => {
    const ui = await boot(null);
    selectMode("existing");
    await flush();
    const field = element<HTMLInputElement>("server-url");
    field.value = "https://one.example";
    field.focus();
    submitForm();
    await flush();
    // Browsers drop focus from a control that becomes disabled; jsdom keeps it, so drop it here.
    expect(field.disabled).toBe(true);
    field.disabled = false;
    field.blur();
    field.disabled = true;
    expect(document.activeElement).toBe(document.body);

    ui.resolveSave({ ok: false, error: "Server did not answer." });
    await flush();
    expect(document.activeElement).toBe(field);
  });

  it("normalizes the address and reports success for the current check", async () => {
    const ui = await boot(null);
    selectMode("existing");
    await flush();
    element<HTMLInputElement>("server-url").value = "one.example";
    element<HTMLButtonElement>("check").click();
    ui.resolveCheck({ ok: true, url: "https://one.example" });
    await flush();

    expect(element<HTMLInputElement>("server-url").value).toBe("https://one.example");
    expect(element("status").textContent).toBe("Lares answered at https://one.example.");
    expect(element("status").getAttribute("data-tone")).toBe("ok");
    expect(element<HTMLButtonElement>("check").disabled).toBe(false);
  });

  it("reports a failed current check", async () => {
    const ui = await boot(null);
    selectMode("existing");
    await flush();
    element<HTMLInputElement>("server-url").value = "https://down.example";
    element<HTMLButtonElement>("check").click();
    ui.resolveCheck({ ok: false, error: "Server did not answer." });
    await flush();

    expect(element("status").textContent).toBe("Server did not answer.");
    expect(element("status").getAttribute("data-tone")).toBe("error");
    expect(element<HTMLButtonElement>("check").disabled).toBe(false);
  });

  it("shows saved headers and saves them with the existing server", async () => {
    const headers = { "CF-Access-Client-Id": "id.access", "CF-Access-Client-Secret": "secret" };
    const ui = await boot({ mode: "existing", serverUrl: "https://one.example", headers });
    expect(element<HTMLDetailsElement>("server-headers-section").open).toBe(true);
    expect(element<HTMLTextAreaElement>("server-headers").value).toBe(
      "CF-Access-Client-Id: id.access\nCF-Access-Client-Secret: secret",
    );

    submitForm();
    await flush();

    expect(ui.saves).toEqual([{ mode: "existing", serverUrl: "https://one.example", headers }]);
  });

  it("refuses a header line without a name before saving", async () => {
    const ui = await boot({ mode: "existing", serverUrl: "https://one.example" });
    element<HTMLTextAreaElement>("server-headers").value = ": value";

    submitForm();
    await flush();

    expect(ui.saves).toEqual([]);
    expect(element("status").textContent).toBe("Invalid custom headers");
  });

  it("renders a current start and follows it until it saves the ready stack", async () => {
    const ui = await boot(null);
    selectMode("new");
    submitForm();
    ui.startResult.resolve(stackState("pulling"));
    await flush();
    expect(element("stack").hidden).toBe(false);
    expect(element("stack-phase").textContent).toBe("Downloading Lares…");
    expect(element<HTMLButtonElement>("continue").disabled).toBe(true);

    ui.resolveStackState(stackState("ready"));
    await flush();
    ui.resolveAppState(null);
    await flush();
    ui.resolveSave({ ok: true });
    await flush();

    expect(element("stack-phase").textContent).toBe("Lares is ready.");
    expect(element("stack-phase").getAttribute("data-tone")).toBe("ok");
    expect(ui.saves).toEqual([{ mode: "new", serverUrl: DEFAULT_LOCAL_URL }]);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
  });

  it("says it is updating, not setting up, when Lares already ran on this computer", async () => {
    const ui = mount({ mode: "new", serverUrl: DEFAULT_LOCAL_URL }, ENGLISH, "win32");
    ui.resolveAppState({ mode: "new", serverUrl: DEFAULT_LOCAL_URL });
    await flush();
    ui.resolveStackState(stackState("checking-docker"));
    await flush();
    expect(element("heading").textContent).toBe("Welcome back");
    expect(element("subheading").textContent).toBe("Starting Lares…");
    expect(element("switch-mode").hidden).toBe(true);

    ui.resolveStackState(stackState("pulling"));
    await flush();
    ui.pushStackState(stackState("pulling"));
    await flush();
    expect(element("heading").textContent).toBe("Updating Lares");
    expect(element("subheading").textContent).toBe("Your chats and settings stay as they are.");
    expect(element("stack-phase").textContent).toBe("Downloading the update…");

    ui.resolveStackState({ ...stackState("failed"), message: "No internet." });
    await flush();
    expect(element("heading").textContent).toBe("Updating Lares");
    expect(element("switch-mode").hidden).toBe(false);
  });

  it("offers no hosted service and no choice screen", async () => {
    await boot(null);
    expect(document.querySelector('input[value="cloud"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Lares Cloud");
    expect(element<HTMLFieldSetElement>("mode-new").closest("fieldset")?.hidden).toBe(true);
    expect(element<HTMLInputElement>("mode-new").checked).toBe(true);
  });

  it("starts This computer by itself on a first launch on a Mac and shows only progress", async () => {
    const ui = await bootMac();
    expect(ui.starts()).toBe(1);
    expect(element("subheading").textContent).toBe("Setting up Lares…");
    ui.startResult.resolve(stackState("pulling"));
    await flush();
    expect(element("stack-phase").textContent).toBe("Downloading Lares…");
    expect(element("continue").hidden).toBe(true);
    expect(element("switch-mode").hidden).toBe(false);

    ui.resolveStackState(stackState("ready"));
    await flush();
    ui.resolveAppState(null);
    await flush();
    ui.resolveSave({ ok: true });
    await flush();
    expect(ui.saves).toEqual([{ mode: "new", serverUrl: DEFAULT_LOCAL_URL }]);
  });

  it("waits for Continue elsewhere, and on a Mac that already chose a server", async () => {
    const other = await boot(null);
    expect(other.starts()).toBe(0);
    const saved = await bootMac({ mode: "existing", serverUrl: "https://one.example" });
    expect(saved.starts()).toBe(0);
    expect(element<HTMLInputElement>("server-url").value).toBe("https://one.example");
  });

  it("keeps the server address one small link away", async () => {
    await boot(null);
    const link = element<HTMLButtonElement>("switch-mode");
    expect(link.textContent).toBe("Connect to a server instead");
    link.click();
    await flush();
    expect(element("panel-existing").hidden).toBe(false);
    expect(element("subheading").textContent).toBe(
      "Connect to a server you or your team already run.",
    );
    expect(link.textContent).toBe("Use this computer instead");
    link.click();
    await flush();
    expect(element("panel-existing").hidden).toBe(true);
    expect(element("panel-new").hidden).toBe(false);
  });

  it("names only the Docker app it is starting", async () => {
    const ui = await bootMac();
    const starting = { ...stackState("docker-not-running"), message: "Starting OrbStack…" };
    ui.startResult.resolve(starting);
    await flush();
    ui.resolveStackState(starting);
    await flush();

    expect(element("stack-phase").textContent).toBe("Starting OrbStack…");
    expect(element("stack-hint").hidden).toBe(true);
    expect(element("continue").textContent).toBe("Check again");
  });

  it("offers the Docker Desktop download as a next step, not an error", async () => {
    const ui = await bootMac();
    const missing = {
      ...stackState("docker-missing"),
      message: "Lares needs Docker Desktop to run on this computer.",
    };
    ui.startResult.resolve(missing);
    await flush();
    ui.resolveStackState(missing);
    await flush();

    expect(element("stack-phase").textContent).toBe(missing.message);
    expect(element("stack-phase").hasAttribute("data-tone")).toBe(false);
    expect(element("stack-hint").hidden).toBe(false);
    expect(element("continue").textContent).toBe("Download Docker Desktop");
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);

    submitForm();
    await flush();
    expect(ui.links).toEqual(["docker-download"]);
    expect(ui.starts()).toBe(1);
  });

  it.each([
    ["win32", "docker-missing", "Download Docker Desktop", true, ["docker-download"], 0],
    ["win32", "docker-not-running", "Open Docker Desktop", true, ["docker-open"], 0],
    ["linux", "docker-not-running", "Check again", false, [], 1],
    ["linux", "docker-missing", "Install Docker", true, ["docker-download"], 0],
  ] as const)(
    "on %s in %s offers %j as the next step",
    async (platform, phase, label, checkAgain, links, starts) => {
      const ui = await boot(null, ENGLISH, platform);
      submitForm();
      ui.startResult.resolve(stackState(phase));
      await flush();
      ui.resolveStackState(stackState(phase));
      await flush();
      const before = ui.starts();

      const button = element<HTMLButtonElement>("continue");
      expect(button.textContent).toBe(label);
      expect(button.hidden).toBe(false);
      expect(button.disabled).toBe(false);
      expect(element("recheck").hidden).toBe(!checkAgain);
      submitForm();
      await flush();
      expect(ui.links).toEqual(links);
      expect(ui.starts() - before).toBe(starts);
    },
  );

  it("waits for an open Docker Desktop, and restarts a stuck one only when pressed", async () => {
    const ui = await boot(null, ENGLISH, "win32");
    submitForm();
    const starting = { ...stackState("docker-not-running"), dockerDesktop: "starting" as const };
    ui.startResult.resolve(starting);
    await flush();
    ui.resolveStackState(starting);
    await flush();
    const button = element<HTMLButtonElement>("continue");
    expect(button.hidden).toBe(true);

    ui.pushStackState({ ...starting, dockerDesktop: "stuck" });
    await flush();
    ui.resolveStackState({ ...starting, dockerDesktop: "stuck" });
    await flush();
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe("Restart Docker");
    expect(ui.restarts()).toBe(0);
    submitForm();
    await flush();
    expect(ui.restarts()).toBe(1);
    expect(ui.links).toEqual([]);
  });

  it("sets Docker up only after a clear yes, and goes on by itself", async () => {
    const ui = await boot(null, ENGLISH, "win32", "idle");
    submitForm();
    ui.startResult.resolve(stackState("docker-missing"));
    await flush();
    ui.resolveStackState(stackState("docker-missing"));
    await flush();
    const button = element<HTMLButtonElement>("continue");
    expect(button.textContent).toBe("Set up Docker for me");
    expect(element("docker-download").hidden).toBe(false);

    submitForm();
    await flush();
    expect(element("docker-consent").hidden).toBe(false);
    element<HTMLButtonElement>("docker-back").click();
    expect(element("docker-consent").hidden).toBe(true);
    element<HTMLButtonElement>("docker-terms").click();
    expect(ui.dockerCalls).toEqual([]);
    expect(ui.links).toEqual(["docker-terms"]);

    submitForm();
    submitForm();
    await flush();
    expect(ui.dockerCalls).toEqual(["start"]);
    expect(button.hidden).toBe(true);
    element<HTMLButtonElement>("docker-back").click();
    expect(ui.dockerCalls).toEqual(["start", "cancel"]);

    ui.pushDockerState("installing");
    expect(element("docker-back").hidden).toBe(true);
    expect(element("switch-mode").hidden).toBe(true);

    const before = ui.starts();
    ui.pushDockerState("installed");
    await flush();
    expect(ui.starts()).toBe(before + 1);
  });

  it.each([
    ["failed", "Set up Docker for me", false],
    ["restart", "Download Docker Desktop", true],
  ] as const)("says why Docker setup ended in %s", async (phase, label, hidden) => {
    const ui = await boot(null, ENGLISH, "win32", "idle");
    submitForm();
    ui.startResult.resolve(stackState("docker-missing"));
    await flush();
    ui.resolveStackState(stackState("docker-missing"));
    await flush();

    ui.pushDockerState(phase, "One sentence.");
    expect(element("stack-phase").textContent).toBe("One sentence.");
    const button = element<HTMLButtonElement>("continue");
    expect(button.hidden).toBe(hidden);
    if (!hidden) expect(button.textContent).toBe(label);
  });

  it("looks for Docker again when asked, and drops the button once it is found", async () => {
    const ui = await boot(null, ENGLISH, "win32");
    submitForm();
    ui.startResult.resolve(stackState("docker-not-running"));
    await flush();
    ui.resolveStackState(stackState("docker-not-running"));
    await flush();
    const before = ui.starts();

    element<HTMLButtonElement>("recheck").click();
    await flush();
    expect(ui.starts()).toBe(before + 1);
    ui.resolveStackState(stackState("pulling"));
    await flush();
    expect(element("recheck").hidden).toBe(true);
  });

  it("carries on after a restart in the middle of setup", async () => {
    const before = await boot(null, ENGLISH, "win32");
    expect(before.starts()).toBe(0);
    submitForm();

    const after = mount(null, ENGLISH, "win32");
    await flush();
    after.resolveStackState(stackState("idle"));
    await flush();
    expect(after.starts()).toBe(1);
  });

  it("does not start by itself once the person chose a server instead", async () => {
    await boot(null, ENGLISH, "win32");
    submitForm();
    selectMode("existing");

    const after = mount(null, ENGLISH, "win32");
    await flush();
    after.resolveStackState(stackState("idle"));
    await flush();
    expect(after.starts()).toBe(0);
  });

  it("keeps looking for Docker in the background and moves on once it answers", async () => {
    vi.useFakeTimers();
    const ui = await bootMac();
    const missing = { ...stackState("docker-missing"), message: "Lares needs Docker Desktop." };
    ui.startResult.resolve(missing);
    await flush();
    ui.resolveStackState(missing);
    await flush();
    expect(ui.starts()).toBe(1);

    vi.advanceTimersByTime(3000);
    await flush();
    expect(ui.starts()).toBe(2);
    // The look itself does not replace the waiting view or lock the download button.
    ui.pushStackState(stackState("checking-docker"));
    ui.resolveStackState(stackState("checking-docker"));
    await flush();
    expect(element("stack-phase").textContent).toBe(missing.message);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(false);

    vi.advanceTimersByTime(1000);
    await flush();
    ui.resolveStackState(stackState("preparing"));
    await flush();
    expect(element("stack-phase").textContent).toBe("Getting ready…");
    expect(element("stack-hint").hidden).toBe(true);
    expect(element<HTMLButtonElement>("continue").disabled).toBe(true);
  });

  it("keeps looking for Docker after a background look fails to read the stack", async () => {
    vi.useFakeTimers();
    const ui = await bootMac();
    const missing = { ...stackState("docker-missing"), message: "Lares needs Docker Desktop." };
    ui.startResult.resolve(missing);
    await flush();
    ui.resolveStackState(missing);
    await flush();

    vi.advanceTimersByTime(3000);
    await flush();
    expect(ui.starts()).toBe(2);
    ui.rejectStackState(new Error("Setup is not active"));
    await flush();

    vi.advanceTimersByTime(3000);
    await flush();
    expect(ui.starts()).toBe(3);
  });

  // The follow may be waiting on the stack, or reading the app's state after the stack became
  // ready, when the person switches to an existing instance.
  for (const leaveAfterReady of [false, true]) {
    it(`saves nothing when This computer is left ${leaveAfterReady ? "after the stack became ready" : "before the stack is ready"}`, async () => {
      const ui = await boot(null);
      selectMode("new");
      submitForm();
      ui.startResult.resolve(stackState("pulling"));
      await flush();
      expect(element("stack-phase").textContent).toBe("Downloading Lares…");

      if (leaveAfterReady) {
        ui.resolveStackState(stackState("ready"));
        await flush();
      }
      selectMode("existing");
      await flush();
      // Answer every read a follow could still make, so a save it would start has started.
      for (let round = 0; round < 3; round += 1) {
        ui.pushStackState(stackState("ready"));
        ui.resolveStackState(stackState("ready"));
        await flush();
        ui.resolveAppState(null);
        await flush();
      }

      expect(ui.saves).toEqual([]);
      expect(element<HTMLButtonElement>("continue").disabled).toBe(false);
    });
  }

  it("lays a right-to-left language out right to left", async () => {
    await boot(null, { lang: "he", dir: "rtl", messages: HE_MESSAGES });
    expect(document.documentElement.lang).toBe("he");
    expect(document.documentElement.dir).toBe("rtl");
    expect(element("continue").textContent).toBe(HE_MESSAGES.Continue);
  });

  it("renders the page and its messages in the app's language", async () => {
    const ui = await boot(null, { lang: "es", dir: "ltr", messages: ES_MESSAGES });
    expect(document.documentElement.lang).toBe("es");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.querySelector("h1")?.textContent).toBe("Te damos la bienvenida a Lares");
    expect(document.querySelector('label[for="mode-new"] .choice-title')?.textContent).toBe(
      "Esta computadora",
    );
    expect(document.querySelector('label[for="mode-new"] .choice-description')?.textContent).toBe(
      "Tus datos se quedan en esta computadora.",
    );
    expect(element("subheading").textContent).toBe("Configurando Lares…");
    expect(element("quit").textContent).toBe("Salir");
    expect(element("quit").title).toBe("Salir de Lares");
    expect(element("stack-details").getAttribute("aria-label")).toBe("Detalles técnicos");
    expect(element<HTMLTextAreaElement>("server-headers").placeholder).toBe("Nombre: valor");
    expect(element("continue").textContent).toBe("Continuar");

    selectMode("existing");
    await flush();
    element<HTMLInputElement>("server-url").value = "one.example";
    element<HTMLButtonElement>("check").click();
    await flush();
    expect(element("status").textContent).toBe("Comprobando…");
    ui.resolveCheck({ ok: true, url: "https://one.example" });
    await flush();
    expect(element("status").textContent).toBe("Lares respondió en https://one.example.");

    selectMode("new");
    submitForm();
    ui.startResult.resolve({ ...stackState("pulling"), layerBytes: { layer: 2.5e6 } });
    await flush();
    expect(element("stack-phase").textContent).toBe("Descargando Lares…");
    expect(element("stack-detail").textContent).toBe("3 MB descargados");
  });

  it.each([
    { language: "English", locale: ENGLISH, separator: ".", template: "{size} downloaded" },
    {
      language: "Polish",
      locale: { lang: "pl", dir: "ltr", messages: PL_MESSAGES } satisfies LaresSetup["locale"],
      separator: ",",
      template: "Pobrano {size}",
    },
  ])("formats installer download sizes in $language", async ({ locale, separator, template }) => {
    const ui = await boot(null, locale);
    selectMode("new");
    submitForm();
    ui.startResult.resolve(stackState("pulling"));
    await flush();
    expect(element("stack-detail").textContent).toBe("");

    const sizes = [
      [42, "42 B"],
      [2_500, "3 kB"],
      [2_500_000, "3 MB"],
      [1_000_000_000, `1${separator}0 GB`],
      [1_150_000_000, `1${separator}2 GB`],
      [1_400_000_000, `1${separator}4 GB`],
    ] as const;
    for (const [bytes, size] of sizes) {
      const stack = { ...stackState("pulling"), layerBytes: { layer: bytes } };
      ui.pushStackState(stack);
      await flush();
      ui.resolveStackState(stack);
      await flush();
      expect(element("stack-detail").textContent).toBe(template.replace("{size}", size));
    }
  });

  it("measures downloads of a known size against their total and leaves unsized ones out", async () => {
    const ui = await boot(null, ENGLISH);
    selectMode("new");
    submitForm();
    ui.startResult.resolve({
      ...stackState("pulling"),
      layerBytes: { server: 5e6, runtime: 0, database: 3e8 },
      layerTotals: { server: 9.7e7, runtime: 2e7 },
    });
    await flush();
    expect(element("stack-detail").textContent).toBe("5 MB of 117 MB");
    expect(element("stack-progress").getAttribute("aria-valuenow")).toBe("22.6");
  });

  it("moves the bar back when a download's size arrives after another has progressed", async () => {
    const ui = await boot(null, ENGLISH);
    selectMode("new");
    submitForm();
    ui.startResult.resolve({
      ...stackState("pulling"),
      layerBytes: { server: 5e7 },
      layerTotals: { server: 1e8 },
    });
    await flush();
    expect(element("stack-progress").getAttribute("aria-valuenow")).toBe("50.0");

    const later = {
      ...stackState("pulling"),
      layerBytes: { server: 5e7, runtime: 0 },
      layerTotals: { server: 1e8, runtime: 1e8 },
    };
    ui.pushStackState(later);
    await flush();
    ui.resolveStackState(later);
    await flush();
    expect(element("stack-progress").getAttribute("aria-valuenow")).toBe("35.0");
  });

  it("renders Polish setup controls and interpolates connection and download status", async () => {
    const ui = await boot(null, { lang: "pl", dir: "ltr", messages: PL_MESSAGES });
    expect(document.documentElement.lang).toBe("pl");
    expect(document.documentElement.dir).toBe("ltr");
    expect(document.querySelector("h1")?.textContent).toBe("Witaj w Lares");
    expect(element("continue").textContent).toBe(PL_MESSAGES.Continue);
    expect(element("stack-details").getAttribute("aria-label")).toBe(
      PL_MESSAGES["Technical details"],
    );
    expect(element<HTMLTextAreaElement>("server-headers").placeholder).toBe(
      PL_MESSAGES["Name: value"],
    );

    selectMode("existing");
    await flush();
    element<HTMLInputElement>("server-url").value = "one.example";
    element<HTMLButtonElement>("check").click();
    await flush();
    expect(element("status").textContent).toBe(PL_MESSAGES["Checking…"]);
    ui.resolveCheck({ ok: true, url: "https://one.example" });
    await flush();
    expect(element("status").textContent).toBe(
      "Lares odpowiedziało pod adresem https://one.example.",
    );

    selectMode("new");
    submitForm();
    ui.startResult.resolve({ ...stackState("pulling"), layerBytes: { layer: 2.5e6 } });
    await flush();
    expect(element("stack-phase").textContent).toBe(PL_MESSAGES["Downloading Lares…"]);
    expect(element("stack-detail").textContent).toBe("Pobrano 3 MB");
  });
});
