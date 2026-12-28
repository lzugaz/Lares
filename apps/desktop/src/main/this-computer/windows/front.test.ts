import { describe, expect, it, vi } from "vitest";
import { windowsFront } from "./front.js";
import type { KeyInput, RawWindow, WindowsSystem } from "./system.js";

const signal = new AbortController().signal;
const raw = (handle: number, title: string, extra: Partial<RawWindow> = {}): RawWindow => ({
  handle,
  pid: handle,
  title,
  className: "App",
  visible: true,
  minimized: false,
  cloaked: false,
  tool: false,
  appWindow: false,
  owned: false,
  topmost: false,
  ...extra,
});

/** A desktop where the windows given are open, and the second of them has the keyboard. */
function desktop(options: { locked?: boolean; elevated?: number; stubborn?: boolean } = {}) {
  const open = [
    raw(1, "Sticky", { topmost: true }),
    raw(2, "Draft"),
    raw(3, "Example", { minimized: true }),
    raw(4, "Lares"),
    raw(5, "Program Manager", { className: "Progman" }),
    raw(6, "Elsewhere", { cloaked: true }),
  ];
  let foreground = 2;
  const sent: KeyInput[] = [];
  const closed: number[] = [];
  const system = {
    windows: () => open,
    program: (pid: number) => `C:\\Apps\\app${pid}.exe`,
    foreground: () => foreground,
    rootOwner: (handle: number) => handle,
    lastPopup: (handle: number) => handle,
    shown: (handle: number) => !closed.includes(handle),
    minimized: (handle: number) => open.find((window) => window.handle === handle)!.minimized,
    hung: () => false,
    refusesInput: (handle: number) => handle === options.elevated,
    restore: (handle: number) => {
      open.find((window) => window.handle === handle)!.minimized = false;
    },
    close: (handle: number) => {
      if (!options.stubborn) closed.push(handle);
    },
    bringForward: vi.fn((handle: number) => {
      if (!options.locked) foreground = handle;
    }),
    keyFor: () => undefined,
    send: (inputs: readonly KeyInput[]) => {
      sent.push(...inputs);
      return inputs.length;
    },
  } satisfies Partial<WindowsSystem>;
  const front = windowsFront({ system: () => system as unknown as WindowsSystem, selfPid: 4 });
  const window = async (title: string) =>
    (await front.windows(signal)).find((open) => open.title === title)!;
  return { front, window, sent, system };
}

describe("Windows without the downloaded helper", () => {
  it("lists other apps' windows, the one with the keyboard first", async () => {
    const { front } = desktop();
    await expect(front.windows(signal)).resolves.toEqual([
      { id: "2", app: "app2", title: "Draft", programs: ["app2"] },
      { id: "3", app: "app3", title: "Example", programs: ["app3"], minimized: true },
      { id: "1", app: "app1", title: "Sticky", programs: ["app1"] },
    ]);
  });

  it("restores a window, brings it forward and presses the keys in it", async () => {
    const { front, window, sent } = desktop();
    await front.perform(
      await window("Example"),
      { kind: "key", key: "t", modifiers: ["cmd"] },
      signal,
    );
    expect(sent.map((input) => "vk" in input && [input.vk, input.up])).toEqual([
      [0x11, false],
      [0x54, false],
      [0x54, true],
      [0x11, true],
    ]);
  });

  it("types Unicode, and line breaks as Return", async () => {
    const { front, window, sent } = desktop();
    await front.perform(await window("Draft"), { kind: "type", text: "ñ\n" }, signal);
    expect(sent).toEqual([
      { unicode: 241, up: false },
      { unicode: 241, up: true },
      { vk: 0x0d, up: false, extended: false },
      { vk: 0x0d, up: true, extended: false },
    ]);
  });

  it.each([
    [{ elevated: 3 }, "admin"],
    [{ locked: true }, "not-front"],
  ])("sends nothing to a window it cannot use: %o", async (options, problem) => {
    const { front, window, sent } = desktop(options);
    await expect(
      front.perform(await window("Example"), { kind: "key", key: "a" }, signal),
    ).rejects.toMatchObject({ problem });
    expect(sent).toEqual([]);
  });

  it("says so when a window stays open", async () => {
    vi.useFakeTimers();
    try {
      const { front, window } = desktop({ stubborn: true });
      const closing = expect(
        front.perform(await window("Draft"), { kind: "window", action: "close" }, signal),
      ).rejects.toMatchObject({ problem: "no-effect" });
      await vi.runAllTimersAsync();
      await closing;
    } finally {
      vi.useRealTimers();
    }
  });
});
