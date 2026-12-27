import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { pollUntil } from "@lares/core/retry";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import type {
  HostScreen,
  HostScreenAction,
  HostScreenMark,
  HostScreenObservation,
} from "./host-screen.js";
import {
  actThenObserve,
  boundedHostScreenTree,
  HOST_SCREEN_MAX_ELEMENTS,
  HOST_SCREEN_MAX_IMAGE_DIMENSION,
  HostScreenError,
} from "./host-screen.js";
import type { FrontStep, FrontWindow, HostScreenFront } from "./host-screen-steps.js";

/** The JSON envelope every agent-desktop command prints. */
export interface AgentDesktopEnvelope {
  ok: boolean;
  data?: unknown;
  error?: { code: string; message?: string; disposition?: { retry?: string } };
}

/** Runs one agent-desktop command to completion and returns its envelope. */
export type AgentDesktopRun = (
  args: readonly string[],
  signal: AbortSignal,
) => Promise<AgentDesktopEnvelope>;

export interface AgentDesktopHostScreenOptions {
  run: AgentDesktopRun;
  /** This app's own process. Driving it could answer its own approval cards. */
  selfPid: number;
  /** Absent where nothing can be drawn over the screen. */
  mark?: HostScreenMark;
  /** Runs physical input with this app's own windows out of the pointer's way. */
  clearOfOwnWindows?: <T>(work: () => Promise<T>) => Promise<T>;
  /** Shrinks a PNG so its long edge is at most `maxDimension`. */
  fitImage?: (
    png: Buffer,
    maxDimension: number,
  ) => { png: Buffer; width: number; height: number } | undefined;
}

export const SCREEN_DRIVER_BLOCKED_MESSAGE =
  "Windows stopped screen control from starting on this computer. Security settings such as Smart App Control can block it; ask the user to check them.";

interface AgentDesktopWindow {
  id: string;
  title?: string;
  app_name: string;
  pid: number;
  accessible?: boolean;
  minimized?: boolean;
  visible?: boolean;
  /** In physical pixels, as the pointer commands take them. */
  bounds?: { x: number; y: number; width: number; height: number };
}

interface AgentDesktopNode {
  ref_id?: string;
  role?: string;
  name?: string;
  value?: string;
  description?: string;
  states?: string[];
  subtree_truncated?: boolean;
  children?: AgentDesktopNode[];
}

interface AgentDesktopRows {
  snapshot_id?: string;
  complete?: boolean;
  tree?: AgentDesktopNode;
  matches?: AgentDesktopNode[];
  window?: { title?: string };
}

interface Target {
  name: string;
  windowId: string;
  title?: string;
  bounds?: AgentDesktopWindow["bounds"];
}

const LAUNCH_WAIT_MS = 4_000;
const LIST_KEPT_MS = 50;
/** Commands that change nothing on the screen. */
const READS = new Set(["list-windows", "snapshot", "find", "screenshot", "get", "clipboard-get"]);
const OBSERVE_TIMEOUT_MS = "8000";
/** How long a browser gets to describe its page: it only starts to once something asks. */
const PAGE_ROWS_WAIT_MS = 6_000;
const PAGE_ROWS_AGAIN_MS = 250;
const ROWS_UNREAD =
  "This window's rows could not be read. Look with a picture and use x and y, or use the keyboard.";
/** How long a field that was just clicked gets to take the keyboard. */
const FOCUS_WAIT_MS = 1_200;
const PASTE_READ_MS = 300;
const FIELD = /^(?:textfield|textarea|searchfield|combobox|edit|spinbutton)$/;
/** Containers that have the keyboard only while no field in them does. */
const CONTAINER = /^(?:window|pane|group|document|application)$/;
/** What a browser shows in place of a page it has not described yet, and the page itself. */
const PAGE_MISSING = /"Chrome Legacy Window"/;
const PAGE_ROWS = /^\s*- (?:\[\d+\] )?document\b/m;
const REF = /^@([^:\s]+):e(\d+)$/;
// The OS calls the app primary shortcut modifier ctrl on Windows; cmd there is the Windows key.
const MODIFIERS = { cmd: "ctrl", ctrl: "ctrl", option: "alt", shift: "shift" } as const;

/** A command the CLI refused, with whether it may already have taken effect. */
class AgentDesktopError extends HostScreenError {
  constructor(
    message: string,
    readonly code: string,
    readonly notDelivered: boolean,
  ) {
    super(message);
  }
}

/**
 * Runs agent-desktop as this app's child, one process per command. Its state root stays apart
 * from any standalone install, and it reads only the environment it needs.
 */
export function agentDesktopCli(options: {
  /** Resolves to the executable, fetching it first if needed. */
  command: () => Promise<string>;
  home: string;
}): AgentDesktopRun {
  return async (args, signal) => {
    const command = await options.command();
    return new Promise((resolve, reject) => {
      execFile(
        command,
        args,
        {
          env: { ...getDefaultEnvironment(), AGENT_DESKTOP_HOME: options.home },
          signal,
          timeout: 60_000,
          maxBuffer: 64 * 1024 * 1024,
          windowsHide: true,
          encoding: "utf8",
        },
        (error, stdout) => {
          if (signal.aborted) return reject(signal.reason);
          const envelope = parseEnvelope(stdout);
          if (envelope) return resolve(envelope);
          reject(
            error?.syscall?.startsWith("spawn")
              ? new HostScreenError(SCREEN_DRIVER_BLOCKED_MESSAGE, "setup")
              : (error ?? new Error("no envelope")),
          );
        },
      );
    });
  };
}

function parseEnvelope(stdout: string): AgentDesktopEnvelope | undefined {
  try {
    const value = JSON.parse(stdout) as AgentDesktopEnvelope;
    return typeof value?.ok === "boolean" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Windows screen control over agent-desktop's UI Automation CLI. Actions are headless unless
 * `front` is set: they never move the pointer, type through the keyboard, or bring a window
 * forward, so gestures that only exist as physical input are refused with a way around them.
 */
export function createAgentDesktopHostScreen(
  options: AgentDesktopHostScreenOptions,
): HostScreen & { front: HostScreenFront } {
  const close = new AbortController();
  // The latest snapshot per window: element numbers in actions refer to it.
  const snapshots = new Map<string, string>();
  // The size of the latest picture per window: points in actions are its pixels.
  const pictures = new Map<string, { width: number; height: number }>();
  /** Every command starts a process, so a list read a moment ago serves until something acts. */
  let listed: { at: number; windows: AgentDesktopWindow[] } | undefined;
  const clear = options.clearOfOwnWindows ?? ((work) => work());

  async function call(app: string, args: string[], signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted();
    // Options come first and take no value, so the command is the first word without dashes.
    if (!READS.has(args.find((arg) => !arg.startsWith("--")) ?? "")) listed = undefined;
    const both = AbortSignal.any([signal, close.signal]);
    let envelope: AgentDesktopEnvelope;
    try {
      envelope = await options.run(args, both);
    } catch (error) {
      if (signal.aborted || error instanceof HostScreenError) throw error;
      throw new HostScreenError("Screen control stopped responding. Try again.");
    }
    if (envelope.ok) return envelope.data;
    const code = envelope.error?.code ?? "INTERNAL";
    const retry = envelope.error?.disposition?.retry;
    const message = refusal(app, code, envelope.error?.message);
    throw new AgentDesktopError(
      retry && retry !== "safe"
        ? `${message} It may have taken effect; check before repeating it.`
        : message,
      code,
      retry === "safe",
    );
  }

  async function listWindows(query: string, signal: AbortSignal): Promise<AgentDesktopWindow[]> {
    if (listed && Date.now() - listed.at < LIST_KEPT_MS) return listed.windows;
    const found = await call(query, ["list-windows"], signal);
    const windows = Array.isArray(found)
      ? (found as AgentDesktopWindow[]).filter((window) => window?.id && window.app_name)
      : [];
    listed = { at: Date.now(), windows };
    return windows;
  }

  /** Only the exact program the user approved, with or without .exe; a near name could be another app. */
  function named(windows: AgentDesktopWindow[], query: string) {
    const wanted = query.trim().toLowerCase();
    return windows.filter((window) => {
      const name = window.app_name.toLowerCase();
      return name === wanted || name === `${wanted}.exe`;
    });
  }

  function notOpen(windows: AgentDesktopWindow[], query: string) {
    const wanted = query.trim().toLowerCase();
    const near = [
      ...new Set(
        windows
          .map((window) => appName(window))
          .filter((name) => name.toLowerCase().includes(wanted)),
      ),
    ].slice(0, 3);
    return new HostScreenError(
      near.length
        ? `No open app is named exactly "${query}". Open apps with similar names: ${near.join(", ")}.`
        : `No app named "${query}" is open. Ask the user to open it, then try again.`,
    );
  }

  function windowsWithin(query: string, ms: number, signal: AbortSignal) {
    return pollUntil(
      async () => {
        const matching = named(await listWindows(query, signal), query);
        return matching.length > 0 && matching;
      },
      { intervalMs: 400, timeoutMs: ms, signal, onTimeout: (): AgentDesktopWindow[] => [] },
    );
  }

  async function target(query: string, signal: AbortSignal, front = false): Promise<Target> {
    const windows = await listWindows(query, signal);
    let matching = named(windows, query);
    if (!matching.length) {
      // Windows launches only programs it can find by bare name, like notepad.
      const launched = await call(query, ["launch", "--", query], signal).catch((error) => {
        if (!(error instanceof HostScreenError)) throw error;
      });
      if (!launched) throw notOpen(windows, query);
      matching = await windowsWithin(query, LAUNCH_WAIT_MS, signal);
    }
    if (matching.some((window) => window.pid === options.selfPid))
      throw new HostScreenError("Lares can't use its own window.");
    const usable = matching.filter(
      (window) => window.accessible !== false && window.visible !== false,
    );
    // The list runs front to back, so the first restored window is the one the user sees.
    let window = usable.find((window) => !window.minimized);
    const name = matching[0] ? appName(matching[0]) : query;
    if (!window && front && usable[0]) {
      const { id } = usable[0];
      await call(name, ["restore", "--window-id", id], signal);
      window = (await listWindows(query, signal)).find((open) => open.id === id && !open.minimized);
    }
    if (!window)
      throw new HostScreenError(
        usable.length
          ? `${name} is minimized. Ask the user to restore its window, then try again.`
          : `${name} is open but shows no window. Ask the user to open one, then try again.`,
      );
    return {
      name,
      windowId: window.id,
      ...(window.title ? { title: window.title } : {}),
      ...(window.bounds ? { bounds: window.bounds } : {}),
    };
  }

  async function rows(found: Target, signal: AbortSignal, query?: string) {
    const scope = ["--window-id", found.windowId, "--timeout-ms", OBSERVE_TIMEOUT_MS];
    const snapshotArgs = ["snapshot", ...scope, "--compact", "--max-depth", "40"];
    const read = (args: string[]) =>
      call(found.name, args, signal) as Promise<AgentDesktopRows | null>;
    let data: AgentDesktopRows | null;
    if (query) {
      try {
        data = await read([
          "find",
          ...scope,
          `--text=${query}`,
          "--limit",
          String(HOST_SCREEN_MAX_ELEMENTS),
        ]);
      } catch (error) {
        if (!(error instanceof AgentDesktopError) || error.code !== "TIMEOUT") throw error;
        // The locator can time out walking a large window even when a compact snapshot succeeds.
        const snapshot = await read(snapshotArgs);
        if (!snapshot?.tree || !snapshot.snapshot_id) throw error;
        const matches: AgentDesktopNode[] = [];
        const text = query.toLowerCase();
        let truncated = snapshot.complete === false;
        function search(node: AgentDesktopNode) {
          if (node.subtree_truncated) truncated = true;
          if (
            [node.name, node.value, node.description].some((value) =>
              value?.toLowerCase().includes(text),
            )
          ) {
            if (matches.length === HOST_SCREEN_MAX_ELEMENTS) {
              truncated = true;
              return;
            }
            matches.push(node);
          }
          for (const child of node.children ?? []) search(child);
        }
        search(snapshot.tree);
        if (!matches.length) throw error;
        data = {
          snapshot_id: snapshot.snapshot_id,
          window: snapshot.window,
          complete: !truncated,
          matches,
        };
      }
    } else {
      data = await read(snapshotArgs);
    }
    const snapshot = typeof data?.snapshot_id === "string" ? data.snapshot_id : "";
    if (snapshot) snapshots.set(found.windowId, snapshot);
    else snapshots.delete(found.windowId);
    const lines: string[] = [];
    let truncated = data?.complete === false;
    const visit = (node: AgentDesktopNode, depth: number, within?: string) => {
      // Rows that say nothing, or repeat the button or link they sit in, only cost reading time.
      const says = node.name?.trim() || node.value?.trim() || node.description?.trim();
      const usable = node.ref_id && (says || !node.states?.includes("disabled"));
      if (!usable && (!says || (node.role === "statictext" && node.name === within))) {
        if (node.subtree_truncated) truncated = true;
        for (const child of node.children ?? []) visit(child, depth, within);
        return;
      }
      if (lines.length >= HOST_SCREEN_MAX_ELEMENTS) {
        truncated = true;
        return;
      }
      lines.push(`${"  ".repeat(depth)}- ${row(node, snapshot)}`);
      if (node.subtree_truncated) truncated = true;
      for (const child of node.children ?? []) visit(child, depth + 1, node.name);
    };
    if (data?.tree) visit(data.tree, 0);
    for (const match of data?.matches ?? []) visit({ ...match, children: [] }, 0);
    return {
      tree: boundedHostScreenTree(lines.join("\n"), truncated),
      title: data?.window?.title || found.title,
    };
  }

  async function screenshot(found: Target, signal: AbortSignal) {
    const data = (await call(
      found.name,
      ["screenshot", "--window-id", found.windowId],
      signal,
    )) as {
      data?: string;
      format?: string;
      width?: number;
      height?: number;
    } | null;
    if (!data?.data || data.format !== "png" || !data.width || !data.height) return undefined;
    const png = Buffer.from(data.data, "base64");
    const fitted =
      Math.max(data.width, data.height) > HOST_SCREEN_MAX_IMAGE_DIMENSION && options.fitImage
        ? options.fitImage(png, HOST_SCREEN_MAX_IMAGE_DIMENSION)
        : { png, width: data.width, height: data.height };
    if (fitted) pictures.set(found.windowId, { width: fitted.width, height: fitted.height });
    return (
      fitted && {
        mimeType: "image/png" as const,
        data: fitted.png.toString("base64"),
        width: fitted.width,
        height: fitted.height,
      }
    );
  }

  /** A window's rows once they are worth reading: the first look at an app often falls short. */
  async function wholeRows(found: Target, signal: AbortSignal) {
    return pollUntil(
      async () => {
        const read = await rows(found, signal).catch((error) => {
          if (error instanceof AgentDesktopError && error.code === "TIMEOUT") return null;
          throw error;
        });
        return read && (!PAGE_MISSING.test(read.tree) || PAGE_ROWS.test(read.tree)) && read;
      },
      {
        intervalMs: PAGE_ROWS_AGAIN_MS,
        timeoutMs: PAGE_ROWS_WAIT_MS,
        signal,
        onTimeout: () =>
          rows(found, signal).catch((error) => {
            if (!(error instanceof AgentDesktopError) || error.code !== "TIMEOUT") throw error;
            // The mouse and keyboard still work in a window that can't describe itself.
            return { tree: ROWS_UNREAD, title: found.title };
          }),
      },
    );
  }

  async function observeTarget(
    found: Target,
    signal: AbortSignal,
    { query, picture = true, front }: { query?: string; picture?: boolean; front?: boolean } = {},
  ): Promise<HostScreenObservation> {
    const [{ tree, title }, image] = await Promise.all([
      front && !query ? wholeRows(found, signal) : rows(found, signal, query),
      // The tree is what bots act on; a window that refuses capture still has one.
      picture
        ? screenshot(found, signal).catch((error) => {
            if (!(error instanceof HostScreenError)) throw error;
          })
        : undefined,
    ]);
    return { app: found.name, ...(title ? { title } : {}), tree, ...(image ? { image } : {}) };
  }

  function ref(found: Target, element: number) {
    const snapshot = snapshots.get(found.windowId);
    if (!snapshot) throw new HostScreenError(`Observe ${found.name} before using element numbers.`);
    return `@${snapshot}:e${element}`;
  }

  async function perform(found: Target, action: HostScreenAction, signal: AbortSignal) {
    const run = (...args: string[]) => call(found.name, args, signal);
    switch (action.kind) {
      case "click":
        if (action.element === undefined)
          throw new HostScreenError(
            "On Windows, click an element number; clicking a point would move the user's pointer.",
          );
        if (action.double || action.button === "right")
          throw new HostScreenError(
            "On Windows, double and right clicks would move the user's pointer. Click the element, or use set or menu instead.",
          );
        await run("click", "--", ref(found, action.element));
        return;
      case "type":
        throw new HostScreenError(
          "On Windows, type would take over the user's keyboard. Use set with the field's whole new text instead.",
        );
      case "set": {
        const element = ref(found, action.element);
        try {
          await run("set-value", "--", element, action.value);
        } catch (error) {
          // A pop-up or list takes its choice by name rather than as a value.
          if (
            !(error instanceof AgentDesktopError) ||
            error.code !== "ACTION_NOT_SUPPORTED" ||
            !error.notDelivered
          )
            throw error;
          await run("select", "--", element, action.value);
        }
        return;
      }
      case "key": {
        if (action.element !== undefined)
          throw new HostScreenError(
            "On Windows, keys go to whichever element has focus. Leave out element, or use set or click instead.",
          );
        const key = action.key.length === 1 ? action.key.toLowerCase() : action.key;
        const modifiers = [...new Set((action.modifiers ?? []).map((name) => MODIFIERS[name]))];
        await run("press", "--window-id", found.windowId, "--", [...modifiers, key].join("+"));
        return;
      }
      case "scroll": {
        if (action.element === undefined && action.x !== undefined)
          throw new HostScreenError(
            "On Windows, scroll an element number; scrolling at a point would move the user's pointer.",
          );
        const area =
          action.element !== undefined
            ? ref(found, action.element)
            : await first(run, ["find", "--window-id", found.windowId, "--role", "scrollarea"]);
        if (!area) throw new HostScreenError(`Nothing in ${found.name} scrolls.`);
        await run(
          "scroll",
          "--direction",
          action.direction,
          "--amount",
          String(action.amount ?? 3),
          "--",
          area,
        );
        return;
      }
      case "menu": {
        const [top, ...items] = action.path;
        const scope = ["--window-id", found.windowId];
        let item = await first(run, [
          "find",
          ...scope,
          "--role",
          "menuitem",
          `--name=${top}`,
          "--exact",
        ]);
        for (const name of items) {
          if (!item) break;
          await run("click", "--", item);
          item = await first(run, [
            "find",
            ...scope,
            "--surface",
            "menu",
            `--name=${name}`,
            "--exact",
          ]);
        }
        if (!item)
          throw new HostScreenError(`${found.name} has no menu item ${action.path.join(" > ")}.`);
        await run("click", "--", item);
        return;
      }
      case "wait":
        await sleep(action.ms, undefined, { signal });
        return;
    }
  }

  /** The screen position of a point in the last picture of a window. */
  function onScreen(found: Target, x: number, y: number) {
    const picture = pictures.get(found.windowId);
    if (!picture || !found.bounds)
      throw new HostScreenError(`Take a picture of ${found.name} before using a point in it.`);
    if (x >= picture.width || y >= picture.height)
      throw new HostScreenError("That point is outside the picture.");
    return {
      x: Math.round(found.bounds.x + (x * found.bounds.width) / picture.width),
      y: Math.round(found.bounds.y + (y * found.bounds.height) / picture.height),
    };
  }

  async function pressKeys(
    found: Pick<Target, "name" | "windowId">,
    keys: { key: string; modifiers?: readonly (keyof typeof MODIFIERS)[]; times?: number },
    signal: AbortSignal,
  ) {
    const name = keys.key.toLowerCase();
    // The driver's delete is Backspace, as on a Mac keyboard.
    const key = name === "delete" ? "forwarddelete" : name;
    const modifiers = [...new Set((keys.modifiers ?? []).map((held) => MODIFIERS[held]))];
    const combo = [...modifiers, key].join("+");
    for (let time = 0; time < (keys.times ?? 1); time += 1)
      await call(
        found.name,
        ["--headed", "press", "--window-id", found.windowId, "--", combo],
        signal,
      );
  }

  /** The field that has the keyboard. Null when the app names none, or something else in it. */
  async function focused(found: Pick<Target, "name" | "windowId">, signal: AbortSignal) {
    const look = async () => {
      const data = (await call(
        found.name,
        ["find", "--window-id", found.windowId, "--state", "focused=true", "--limit", "20"],
        signal,
      ).catch((error) => {
        if (error instanceof AgentDesktopError && error.code === "TIMEOUT") return null;
        throw error;
      })) as { matches?: AgentDesktopNode[] } | null;
      const inside = (data?.matches ?? []).filter((match) => !CONTAINER.test(match.role ?? ""));
      const field = inside.findLast((match) => match.ref_id && FIELD.test(match.role ?? ""));
      // A list under a field can say it has the keyboard while the field is what takes the keys.
      return inside.length ? { ref: field?.ref_id } : null;
    };
    const held = await pollUntil(look, {
      intervalMs: 150,
      timeoutMs: FOCUS_WAIT_MS,
      signal,
      onTimeout: (): { ref: string | undefined } => ({ ref: undefined }),
    });
    return held.ref;
  }

  /** Takes what the person has copied, and gives back the way to return it. */
  async function keepClipboard(app: string, signal: AbortSignal) {
    const had = (await call(app, ["clipboard-get", "--format", "auto"], signal)) as {
      text?: string;
      file_urls?: string[];
      path?: string;
    } | null;
    const picture = had?.path;
    const back = had?.text
      ? ["clipboard-set", "--", had.text]
      : had?.file_urls?.length
        ? ["clipboard-set", ...had.file_urls.map((file) => `--file-url=${file}`)]
        : picture
          ? ["clipboard-set", `--image=${picture}`]
          : ["clipboard-clear"];
    return async () => {
      try {
        await call(app, back, close.signal);
      } finally {
        if (picture) await rm(picture, { force: true });
      }
    };
  }

  /** Puts a line in through the clipboard, for apps that don't say which field takes the keys. */
  async function paste(
    found: Pick<Target, "name" | "windowId">,
    line: string,
    signal: AbortSignal,
  ) {
    const putBack = await keepClipboard(found.name, signal);
    try {
      await call(found.name, ["clipboard-set", "--", line], signal);
      await pressKeys(found, { key: "v", modifiers: ["ctrl"] }, signal);
      // The app reads the clipboard when it gets to the key press.
      await sleep(PASTE_READ_MS, undefined, { signal });
    } finally {
      await putBack();
    }
  }

  /** The middle of an element on the screen. */
  async function centre(app: string, element: string, signal: AbortSignal) {
    const data = (await call(app, ["get", element, "--property", "bounds"], signal)) as {
      value?: AgentDesktopWindow["bounds"];
    } | null;
    const box = data?.value;
    if (!box?.width || !box.height)
      throw new HostScreenError("That element is not on the screen. Scroll to it first.");
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  }

  async function clickOn(
    found: Pick<Target, "name" | "windowId">,
    element: string,
    signal: AbortSignal,
  ) {
    const at = await centre(found.name, element, signal);
    await call(found.name, ["focus-window", "--window-id", found.windowId], signal);
    await call(found.name, ["--headed", "mouse-click", `--xy=${at.x},${at.y}`], signal);
  }

  /** Types as the person would, into one element or whatever has the keyboard. */
  async function typeText(
    found: Pick<Target, "name" | "windowId">,
    text: string,
    signal: AbortSignal,
    element?: string,
  ) {
    const run = (...args: string[]) => call(found.name, args, signal);
    const scope = ["--window-id", found.windowId];
    await run("focus-window", ...scope);
    for (const [index, line] of text.split(/\r\n|\r|\n/).entries()) {
      // Typed text carries no Enter, so each line break is pressed.
      if (index) await pressKeys(found, { key: "return" }, signal);
      if (!line) continue;
      const field = element ?? (await focused(found, signal));
      if (!field) {
        await paste(found, line, signal);
        continue;
      }
      const type = () => run("--headed", "type", "--", field, line);
      await type().catch(async (error) => {
        if (!element || !(error instanceof AgentDesktopError) || !error.notDelivered) throw error;
        // Some fields only take the keyboard once they are really clicked.
        await clickOn(found, element, signal);
        await type();
      });
    }
  }

  /** What `perform` refuses or can only do unseen, done with the person's mouse and keyboard. */
  async function performByHand(found: Target, action: HostScreenAction, signal: AbortSignal) {
    const run = (...args: string[]) => call(found.name, args, signal);
    const wanted = "element" in action ? action.element : undefined;
    const element = wanted === undefined ? undefined : ref(found, wanted);
    switch (action.kind) {
      case "click": {
        if (element) {
          if (action.button === "right") await run("--headed", "right-click", "--", element);
          else if (action.double) await run("--headed", "double-click", "--", element);
          else
            await run("--headed", "click", "--", element).catch((error) => {
              if (!(error instanceof AgentDesktopError) || !error.notDelivered) throw error;
              // A text field, say, has nothing to press, but the mouse can click it.
              return clickOn(found, element, signal);
            });
          return;
        }
        if (action.x === undefined || action.y === undefined)
          throw new HostScreenError("click needs an element or both x and y.");
        const at = onScreen(found, action.x, action.y);
        await run("focus-window", "--window-id", found.windowId);
        await run(
          "--headed",
          "mouse-click",
          `--xy=${at.x},${at.y}`,
          "--button",
          action.button ?? "left",
          "--count",
          action.double ? "2" : "1",
        );
        return;
      }
      case "type":
        return typeText(found, action.text, signal, element);
      case "key":
        if (element) await run("--headed", "focus", "--", element);
        return pressKeys(found, action, signal);
      case "scroll": {
        if (element) return perform(found, action, signal);
        if (!found.bounds) return perform(found, action, signal);
        const { bounds } = found;
        const at =
          action.x !== undefined && action.y !== undefined
            ? onScreen(found, action.x, action.y)
            : {
                x: Math.round(bounds.x + bounds.width / 2),
                y: Math.round(bounds.y + bounds.height / 2),
              };
        const amount = action.amount ?? 3;
        const [axis, lines] = {
          up: ["dy", amount],
          down: ["dy", -amount],
          left: ["dx", -amount],
          right: ["dx", amount],
        }[action.direction];
        await run("focus-window", "--window-id", found.windowId);
        await run("--headed", "mouse-wheel", `--x=${at.x}`, `--y=${at.y}`, `--${axis}=${lines}`);
        return;
      }
      case "drag": {
        const from = onScreen(found, action.x, action.y);
        const to = onScreen(found, action.toX, action.toY);
        await run("focus-window", "--window-id", found.windowId);
        await run("--headed", "drag", `--from-xy=${from.x},${from.y}`, `--to-xy=${to.x},${to.y}`);
        return;
      }
      case "mark": {
        if (!options.mark) throw new HostScreenError("Nothing can be drawn on this screen.");
        const { label, shape } = action;
        if (element) {
          return options.mark(await centre(found.name, element, signal), { label, shape });
        }
        if (action.x === undefined || action.y === undefined)
          throw new HostScreenError("mark needs an element or both x and y.");
        return options.mark(onScreen(found, action.x, action.y), { label, shape });
      }
      default:
        return perform(found, action, signal);
    }
  }

  /** Steps the person asked for and is watching, so these may use their keyboard. */
  async function performInFront(window: FrontWindow, step: FrontStep, signal: AbortSignal) {
    const scope = ["--window-id", window.id];
    const run = (...args: string[]) => call(window.app, args, signal);
    switch (step.kind) {
      case "key":
        return pressKeys({ name: window.app, windowId: window.id }, step, signal);
      case "type":
        return typeText({ name: window.app, windowId: window.id }, step.text, signal);
      case "scroll":
        return perform(
          { name: window.app, windowId: window.id },
          { kind: "scroll", direction: step.direction, amount: step.amount },
          signal,
        );
      case "window":
        // The driver holds back Alt+F4 unless told it is meant; the app still asks to save.
        if (step.action === "close")
          await run("--headed", "press", ...scope, "--force", "--", "alt+f4");
        else await run("minimize", ...scope);
        return;
    }
  }

  const front: HostScreenFront = {
    async windows(signal) {
      return (await listWindows("", signal)).flatMap((window) =>
        window.pid === options.selfPid ||
        window.accessible === false ||
        window.visible === false ||
        !window.title
          ? []
          : [
              {
                id: window.id,
                app: appName(window),
                title: window.title,
                programs: [appName(window).toLowerCase()],
                ...(window.minimized ? { minimized: true } : {}),
              },
            ],
      );
    },
    async focus(window, signal) {
      await call(window.app, ["focus-window", "--window-id", window.id], signal);
    },
    perform: performInFront,
  };

  return {
    front,
    async observe(scope, app, observeOptions) {
      const { query, image, front } = observeOptions ?? {};
      return observeTarget(await target(app, scope.signal, front), scope.signal, {
        query,
        picture: image,
        front,
      });
    },
    act(scope, app, actions, actOptions) {
      const byHand = actOptions?.front === true;
      // Find the window again each time: the last action may have closed it or opened another.
      return actThenObserve(
        scope.signal,
        actions,
        async (action) => {
          const found = await target(app, scope.signal, byHand);
          if (byHand) await clear(() => performByHand(found, action, scope.signal));
          else await perform(found, action, scope.signal);
        },
        // The rows say what changed; whoever watches asks for a picture when they are not enough.
        async () =>
          observeTarget(await target(app, scope.signal), scope.signal, {
            picture: !byHand,
            front: byHand,
          }),
        { guard: scope.guard, look: actOptions?.observe },
      );
    },
    async close() {
      close.abort();
    },
  };
}

/** The first match's element, or undefined when nothing matches. */
async function first(run: (...args: string[]) => Promise<unknown>, args: string[]) {
  const data = (await run(...args, "--first")) as { match?: AgentDesktopNode | null } | null;
  return data?.match?.ref_id;
}

function appName(window: AgentDesktopWindow) {
  return window.app_name.replace(/\.exe$/i, "");
}

function row(node: AgentDesktopNode, snapshot: string) {
  const match = node.ref_id ? REF.exec(node.ref_id) : null;
  const parts = [
    ...(match && match[1] === snapshot ? [`[${match[2]}]`] : []),
    node.role || "element",
    ...(node.name ? [JSON.stringify(node.name)] : []),
    ...(node.value && node.value !== node.name ? [`= ${JSON.stringify(node.value)}`] : []),
    ...(node.states?.length ? [`(${node.states.join(", ")})`] : []),
  ];
  return parts.join(" ");
}

/** What a refused command means for the bot, without the CLI's internals or file paths. */
function refusal(app: string, code: string, message: string | undefined) {
  switch (code) {
    case "STALE_REF":
    case "SNAPSHOT_NOT_FOUND":
    case "ELEMENT_NOT_FOUND":
    case "AMBIGUOUS_TARGET":
      return `${app} changed since the last observation. Observe it again and use the new element numbers.`;
    case "POLICY_DENIED":
      return `Windows won't send that to ${app} without taking over the user's pointer or keyboard. Use click, set, or menu instead.`;
    case "PERM_DENIED":
      return `Windows doesn't let Lares use ${app}, usually because it runs as administrator.`;
    case "APP_UNRESPONSIVE":
      return `${app} is not responding.`;
    case "TIMEOUT":
      return `${app} didn't respond in time. The element may be disabled or still loading.`;
    case "APP_NOT_FOUND":
    case "WINDOW_NOT_FOUND":
      return `${app}'s window closed.`;
    case "ACTION_FAILED":
    case "ACTION_NOT_SUPPORTED":
    case "INVALID_ARGS":
      return message || "That element can't do that.";
    default:
      return "Screen control failed. Try again.";
  }
}
