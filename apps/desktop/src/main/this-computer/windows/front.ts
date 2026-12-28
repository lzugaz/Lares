import { setTimeout as sleep, setImmediate as yielded } from "node:timers/promises";
import { HostScreenError } from "@lares/adapters/host-screen";
import type { FrontStep, FrontWindow, HostScreenFront } from "@lares/adapters/host-screen-steps";
import { pollUntil } from "@lares/core/retry";
import type { KeyInput, WindowsSystem } from "./system.js";

/** The taskbar and desktop are windows too, and nothing is ever typed into them. */
const SHELL_CLASSES = new Set(["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"]);
/** How long Windows gets to bring a window forward before the next way of asking. */
const FORWARD_WAIT_MS = 150;
const EFFECT_WAIT_MS = 2_000;
const LOOK_AGAIN_MS = 10;
/** Characters sent at a time: some apps drop what arrives all at once. */
const TYPE_BATCH = 32;
const TYPE_PAUSE_MS = 8;
const WHEEL_NOTCH = 120;

const VK = { ctrl: 0x11, shift: 0x10, alt: 0x12 } as const;
// Windows has no Command key: what the request means by it is Control there.
const MODIFIERS = { cmd: VK.ctrl, ctrl: VK.ctrl, option: VK.alt, shift: VK.shift } as const;
const KEYS: Record<string, number> = {
  return: 0x0d,
  enter: 0x0d,
  escape: 0x1b,
  esc: 0x1b,
  tab: 0x09,
  space: 0x20,
  backspace: 0x08,
  delete: 0x2e,
  insert: 0x2d,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  ";": 0xba,
  "=": 0xbb,
  plus: 0xbb,
  ",": 0xbc,
  "-": 0xbd,
  ".": 0xbe,
  "/": 0xbf,
  "`": 0xc0,
  "[": 0xdb,
  "\\": 0xdc,
  "]": 0xdd,
  "'": 0xde,
};
/** Keys the keyboard marks as extended: the block between the letters and the number pad. */
const EXTENDED = new Set([0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2d, 0x2e]);

function virtualKey(system: WindowsSystem, key: string): number {
  const name = key.toLowerCase();
  const code =
    KEYS[name] ??
    (/^[a-z0-9]$/.test(name) ? name.toUpperCase().charCodeAt(0) : undefined) ??
    (/^f(?:[1-9]|1[0-9]|2[0-4])$/.test(name) ? 0x6f + Number(name.slice(1)) : undefined) ??
    (key.length === 1 ? system.keyFor(key) : undefined);
  if (code === undefined) throw new HostScreenError(`There is no "${key}" key.`);
  return code;
}

function chord(keys: readonly number[]): KeyInput[] {
  const input = (vk: number, up: boolean): KeyInput => ({ vk, up, extended: EXTENDED.has(vk) });
  return [...keys.map((vk) => input(vk, false)), ...keys.toReversed().map((vk) => input(vk, true))];
}

/** A character as the keyboard would send it. Line breaks and tabs are their own keys. */
function character(unit: string): KeyInput[] {
  if (unit === "\n") return chord([KEYS.return!]);
  if (unit === "\t") return chord([KEYS.tab!]);
  const code = unit.charCodeAt(0);
  return [
    { unicode: code, up: false },
    { unicode: code, up: true },
  ];
}

interface WindowsFrontOptions {
  /** Bound when first asked for, so nothing of Windows loads until then. */
  system: () => WindowsSystem;
  /** Absent in tests that stand in for Windows. */
  atAddressBar?: () => boolean;
  /** This app's own process, whose windows are never driven. */
  selfPid: number;
  /** Runs pointer input with this app's own windows out of the pointer's way. */
  clearOfOwnWindows?: <T>(work: () => Promise<T>) => Promise<T>;
}

/**
 * Lists, raises and types into windows through Windows itself, inside this app: no other program
 * has to start, so the everyday steps work even where an unsigned one is refused.
 */
export function windowsFront(options: WindowsFrontOptions): HostScreenFront {
  const clear = options.clearOfOwnWindows ?? ((work) => work());

  function list(): FrontWindow[] {
    const system = options.system();
    const foreground = system.rootOwner(system.foreground());
    const open = system
      .windows()
      .filter(
        (window) =>
          window.pid !== options.selfPid &&
          window.visible &&
          !window.cloaked &&
          window.title &&
          !(window.tool && !window.appWindow) &&
          !(window.owned && !window.appWindow) &&
          !SHELL_CLASSES.has(window.className),
      );
    // The one with the keyboard comes first; those that only float above the rest, last.
    const rank = (window: (typeof open)[number]) =>
      window.handle === foreground ? 0 : window.topmost ? 2 : 1;
    return open
      .toSorted((a, b) => rank(a) - rank(b))
      .map((window) => {
        const app =
          system
            .program(window.pid)
            ?.split("\\")
            .at(-1)
            ?.replace(/\.exe$/i, "") || "app";
        return {
          id: String(window.handle),
          app,
          title: window.title,
          programs: [app.toLowerCase()],
          ...(window.minimized ? { minimized: true } : {}),
        };
      });
  }

  const isFront = (handle: number) => {
    const system = options.system();
    return system.rootOwner(system.foreground()) === handle;
  };

  function until(seen: () => boolean, timeoutMs: number, signal: AbortSignal) {
    return pollUntil(async () => seen(), {
      intervalMs: LOOK_AGAIN_MS,
      timeoutMs,
      signal,
      onTimeout: () => false,
    });
  }

  function refuseElevated(window: FrontWindow) {
    if (options.system().refusesInput(Number(window.id)))
      throw new HostScreenError(
        `${window.app} runs as administrator, and Windows lets no other app type into it.`,
        "admin",
      );
  }

  /**
   * Windows only lets a window take the keyboard from whoever has it in some cases, so this asks
   * the plain way first, then joined to the other window's input, then as the last to send input.
   */
  async function focus(window: FrontWindow, signal: AbortSignal) {
    const system = options.system();
    const handle = Number(window.id);
    const refused = () =>
      new HostScreenError(`Windows would not bring ${window.app} to the front.`, "not-front");
    if (system.hung(handle)) throw refused();
    if (system.minimized(handle)) {
      system.restore(handle);
      await until(() => !system.minimized(handle), EFFECT_WAIT_MS, signal);
    }
    if (isFront(handle)) return;
    for (const way of ["plain", "joined", "after-input"] as const) {
      // A dialog over the window is what takes the keyboard.
      system.bringForward(system.lastPopup(handle), way);
      if (await until(() => isFront(handle), FORWARD_WAIT_MS, signal)) return;
    }
    throw refused();
  }

  /** Sends to one window only: what the person has switched to since gets nothing. */
  function send(window: FrontWindow, inputs: KeyInput[], signal: AbortSignal) {
    signal.throwIfAborted();
    if (!isFront(Number(window.id)))
      throw new HostScreenError(`${window.app} is no longer in front.`, "not-front");
    if (options.system().send(inputs) !== inputs.length)
      throw new HostScreenError("Windows did not take that input.", "not-front");
  }

  async function type(window: FrontWindow, text: string, signal: AbortSignal) {
    // By UTF-16 units, which is what Windows takes: a pair arrives as its two halves.
    const units = text.replace(/\r\n?/g, "\n").split("");
    for (let at = 0; at < units.length; at += TYPE_BATCH) {
      if (at) await sleep(TYPE_PAUSE_MS, undefined, { signal });
      send(window, units.slice(at, at + TYPE_BATCH).flatMap(character), signal);
    }
  }

  async function scroll(
    window: FrontWindow,
    step: Extract<FrontStep, { kind: "scroll" }>,
    signal: AbortSignal,
  ) {
    const system = options.system();
    const { x, y, width, height } = system.bounds(Number(window.id));
    const horizontal = step.direction === "left" || step.direction === "right";
    const delta = step.direction === "up" || step.direction === "right" ? 1 : -1;
    await clear(async () => {
      // The wheel goes to whatever is under the pointer, which is put back afterwards.
      const had = system.pointer();
      system.movePointer(Math.round(x + width / 2), Math.round(y + height / 2));
      try {
        for (let notch = 0; notch < step.amount; notch += 1) {
          signal.throwIfAborted();
          system.wheel(delta * WHEEL_NOTCH, horizontal);
          await yielded();
        }
        // The window under the pointer is chosen as the input is handled, not as it is sent.
        await sleep(60);
      } finally {
        system.movePointer(had.x, had.y);
      }
    });
  }

  async function changeWindow(
    window: FrontWindow,
    action: "close" | "minimize",
    signal: AbortSignal,
  ) {
    const system = options.system();
    const handle = Number(window.id);
    if (action === "minimize") system.minimize(handle);
    else system.close(handle);
    const done = await until(
      () =>
        action === "minimize"
          ? system.minimized(handle)
          : !system.shown(handle) || system.lastPopup(handle) !== handle,
      EFFECT_WAIT_MS,
      signal,
    );
    if (!done)
      throw new HostScreenError(
        action === "close" ? `${window.app} did not close.` : `${window.app} was not minimized.`,
        "no-effect",
      );
  }

  return {
    verifies: true,
    ...(options.atAddressBar ? { atAddressBar: options.atAddressBar } : {}),
    windows: async () => list(),
    focus,
    async perform(window, step, signal) {
      refuseElevated(window);
      await focus(window, signal);
      switch (step.kind) {
        case "key": {
          const keys = [
            ...new Set((step.modifiers ?? []).map((held) => MODIFIERS[held])),
            virtualKey(options.system(), step.key),
          ];
          for (let time = 0; time < (step.times ?? 1); time += 1) {
            if (time) await sleep(TYPE_PAUSE_MS, undefined, { signal });
            send(window, chord(keys), signal);
          }
          return;
        }
        case "type":
          return type(window, step.text, signal);
        case "scroll":
          return scroll(window, step, signal);
        case "window":
          return changeWindow(window, step.action, signal);
      }
    },
  };
}
