import { bestEffort, getLogger } from "@lares/logging";
import type { BrowserWindow, Display } from "electron";
import { screen } from "electron";
import { overlayWindow } from "./live-marks.js";
import { actingOverlayUrl } from "./live-overlay.js";

/** A task that says nothing for this long was lost, and its frame goes with it. */
const LOST_AFTER_MS = 2 * 60_000;

/**
 * Shows that Mercury is working: a frame round the display and a pointer of its own. One window
 * for the whole task, updated in place. Nothing here is waited on.
 */
export function createActingOverlay(platform: NodeJS.Platform) {
  let overlay: BrowserWindow | null = null;
  let display: Display | null = null;
  let ready: Promise<unknown> = Promise.resolve();
  let lost: NodeJS.Timeout | undefined;

  function off() {
    clearTimeout(lost);
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = null;
    display = null;
  }

  function keep() {
    clearTimeout(lost);
    lost = setTimeout(off, LOST_AFTER_MS);
  }

  function show(on: Display) {
    if (overlay && !overlay.isDestroyed()) {
      if (display?.id !== on.id) overlay.setBounds(on.bounds);
      display = on;
      return;
    }
    const win = overlayWindow(on);
    overlay = win;
    display = on;
    // A frame that cannot be drawn must never stop the work.
    ready = win.loadURL(actingOverlayUrl()).then(
      () => {
        if (overlay === win && !win.isDestroyed()) win.showInactive();
      },
      (error) => getLogger().warn("The working frame could not be drawn", { error }),
    );
  }

  return {
    set(active: boolean) {
      if (!active) return off();
      if (!overlay) show(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()));
      keep();
    },
    /** A spot Mercury clicks or types at, in the screen driver's own coordinates. */
    point(spot: { x: number; y: number }, click: boolean) {
      if (!overlay) return;
      // The Windows driver counts physical pixels; everything here counts scaled ones.
      const at = platform === "win32" ? screen.screenToDipPoint(spot) : spot;
      show(screen.getDisplayNearestPoint(at));
      keep();
      const win = overlay;
      const x = Math.round(at.x - display!.bounds.x);
      const y = Math.round(at.y - display!.bounds.y);
      void bestEffort(
        "move Mercury's pointer",
        ready.then(() => win.webContents.executeJavaScript(`mercury(${x},${y},${click})`)),
      );
    },
  };
}
