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

describe("acting overlay", () => {
  it("keeps one window for a task, follows it to another display, and clears at once", () => {
    const overlay = createActingOverlay("win32");
    overlay.point({ x: 10, y: 10 }, true);
    expect(windows).toHaveLength(0);
    overlay.set(true);
    // Returns with the page still loading: a step never waits for it.
    expect(overlay.point({ x: 3000, y: 300 }, true)).toBeUndefined();
    overlay.set(true);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.setBounds).toHaveBeenCalledWith(expect.objectContaining({ x: 1920 }));
    expect(windows[0]!.setContentProtection).toHaveBeenCalledWith(true);
    overlay.set(false);
    expect(windows[0]!.destroy).toHaveBeenCalled();
  });

  it("goes by itself when a task is lost", () => {
    vi.useFakeTimers();
    createActingOverlay("darwin").set(true);
    vi.advanceTimersByTime(2 * 60_000);
    expect(windows[0]!.destroy).toHaveBeenCalled();
  });
});
