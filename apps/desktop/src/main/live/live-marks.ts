import type { HostScreenMark, HostScreenPoint } from "@lares/adapters/host-screen";
import type { BrowserWindow, Display } from "electron";
import { screen, BrowserWindow as Window } from "electron";
import { liveOverlayUrl } from "./live-overlay.js";

const SHOWN_MS = 5_000;

/** A see-through window over a display that takes no click and no focus, and no capture shows. */
export function overlayWindow(display: Display): BrowserWindow {
  const win = new Window({
    ...display.bounds,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  win.setIgnoreMouseEvents(true);
  win.setAlwaysOnTop(true, "screen-saver");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setContentProtection(true);
  return win;
}

/** Marks drawn over the person's screen for a few seconds. They never take a click. */
export function createScreenMarks(platform: NodeJS.Platform) {
  let overlay: BrowserWindow | null = null;
  let timer: NodeJS.Timeout | undefined;
  let shown: { display: number; marks: HostScreenPoint[] } | null = null;

  function clear() {
    clearTimeout(timer);
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = null;
    shown = null;
  }

  async function draw(display: Display, marks: HostScreenPoint[]) {
    clear();
    shown = { display: display.id, marks };
    const win = overlayWindow(display);
    overlay = win;
    await win.loadURL(liveOverlayUrl(marks, display.bounds));
    if (overlay !== win || win.isDestroyed()) return;
    win.showInactive();
    timer = setTimeout(clear, SHOWN_MS);
  }

  /** Marks made one after the other stay up together, as steps to follow. */
  const at: HostScreenMark = async (spot, mark) => {
    // The Windows driver counts physical pixels; everything here counts scaled ones.
    const point = platform === "win32" ? screen.screenToDipPoint(spot) : spot;
    const display = screen.getDisplayNearestPoint(point);
    const { x, y, width, height } = display.bounds;
    const thousandths = (value: number, size: number) =>
      Math.min(1_000, Math.max(0, Math.round((value / size) * 1_000)));
    await draw(display, [
      ...(shown?.display === display.id ? shown.marks : []),
      { ...mark, x: thousandths(point.x - x, width), y: thousandths(point.y - y, height) },
    ]);
  };

  return { draw, at, clear };
}
