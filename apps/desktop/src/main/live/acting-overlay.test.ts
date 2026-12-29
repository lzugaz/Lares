import type { Display } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";

const windows: ReturnType<typeof fakeWindow>[] = [];
function fakeWindow() {
  let destroyed = false;
  return {
    setIgnoreMouseEvents: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    setContentProtection: vi.fn(),
    // A page that takes forever to load.
    loadURL: vi.fn(() => new Promise<void>(() => {})),
    showInactive: vi.fn(),
    setBounds: vi.fn(),
    webContents: { executeJavaScript: vi.fn() },
    isDestroyed: () => destroyed,
    destroy: vi.fn(() => {
      destroyed = true;
    }),
  };
}

vi.mock("electron", () => ({
  // Called with `new`, which gives back what this returns; an arrow function could not be.
  BrowserWindow: function BrowserWindow() {
    const win = fakeWindow();
    windows.push(win);
    return win;
  },
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: ({ x }: { x: number }) => ({
      id: x < 1920 ? 1 : 2,
      bounds: { x: x < 1920 ? 0 : 1920, y: 0, width: 1920, height: 1080 },
    }),
    screenToDipPoint: ({ x, y }: { x: number; y: number }) => ({ x: x / 1.5, y: y / 1.5 }),
  },
}));

const { createActingOverlay } = await import("./acting-overlay.js");

afterEach(() => {
  windows.length = 0;
  vi.useRealTimers();
});

const raise = vi.fn();
const on = (id: number) => ({
  where: () => ({ id, bounds: { x: (id - 1) * 1920, y: 0, width: 1920, height: 1080 } }) as Display,
  raise,
});

describe("acting overlay", () => {
  it("keeps one window for a task, follows it to another display, and back to the box", () => {
    const overlay = createActingOverlay("win32");
    overlay.work("box", true);
    overlay.point({ x: 10, y: 10 }, true);
    // Nothing holds a frame, so work alone draws none.
    expect(windows).toHaveLength(0);
    overlay.hold("box", on(1));
    overlay.work("box", true);
    // Returns with the page still loading: a step never waits for it.
    expect(overlay.point({ x: 3000, y: 300 }, true)).toBeUndefined();
    expect(windows).toHaveLength(1);
    expect(windows[0]!.setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1920 }));
    expect(windows[0]!.setContentProtection).toHaveBeenCalledWith(true);
    overlay.work("box", false);
    expect(windows[0]!.setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ x: 0 }));
    expect(windows[0]!.destroy).not.toHaveBeenCalled();
    overlay.release("box");
    expect(windows[0]!.destroy).toHaveBeenCalled();
  });

  it("stays while the box or Live still needs it", () => {
    const overlay = createActingOverlay("darwin");
    overlay.hold("live", on(1));
    overlay.hold("box", on(2));
    overlay.release("box");
    expect(windows[0]!.destroy).not.toHaveBeenCalled();
    overlay.hold("box", on(2));
    overlay.release("live");
    expect(windows).toHaveLength(1);
    expect(windows[0]!.destroy).not.toHaveBeenCalled();
    overlay.release("box");
    expect(windows[0]!.destroy).toHaveBeenCalled();
  });

  it("outlasts a lost task, and goes when its owner left without saying", () => {
    vi.useFakeTimers();
    const overlay = createActingOverlay("darwin");
    let open = true;
    overlay.hold("box", { where: () => (open ? on(1).where() : null), raise });
    overlay.work("box", true);
    vi.advanceTimersByTime(2 * 60_000);
    // The task is taken as lost: the frame stays for the open box, with no pointer to move.
    expect(windows[0]!.destroy).not.toHaveBeenCalled();
    overlay.point({ x: 10, y: 10 }, true);
    expect(windows[0]!.webContents.executeJavaScript).not.toHaveBeenCalled();
    open = false;
    vi.advanceTimersByTime(2 * 60_000);
    expect(windows[0]!.destroy).toHaveBeenCalled();
  });
});
