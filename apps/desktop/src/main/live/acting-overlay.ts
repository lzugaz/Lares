import { bestEffort, getLogger } from "@lares/logging";
import type { BrowserWindow, Display } from "electron";
import { screen } from "electron";
import { desktop } from "../desktop-state.js";
import { actingOverlayUrl } from "./acting-page.js";
import { overlayWindow } from "./live-marks.js";

/** A task that says nothing for this long was lost, and its pointer goes with it. */
const LOST_AFTER_MS = 2 * 60_000;

/** What keeps the frame up, the first one open deciding which display it is on. */
const OWNERS = ["box", "live"] as const;
type Owner = (typeof OWNERS)[number];
export interface Holder {
  /** The display the owner is on, or null once it is gone. */
  where: () => Display | null;
  /** Puts the owner's own window back over the frame, which would otherwise cover it. */
  raise: () => void;
}

/**
 * Shows that Mercury is on: a frame round the display while its box or Live is open, and a pointer
 * of its own while work runs. One window, updated in place. Nothing here is waited on.
 */
export function createActingOverlay(platform: NodeJS.Platform) {
  let overlay: BrowserWindow | null = null;
  let display: Display | null = null;
  let ready: Promise<unknown> = Promise.resolve();
  let lost: NodeJS.Timeout | undefined;
  let pointing = false;
  const holders = new Map<Owner, Holder>();
  const working = new Set<Owner>();

  function off() {
    clearTimeout(lost);
    if (overlay && !overlay.isDestroyed()) overlay.destroy();
    overlay = null;
    display = null;
    pointing = false;
  }

  /** The display of the first owner still open. Those that are gone are dropped. */
  function home() {
    for (const owner of OWNERS) {
      const at = holders.get(owner)?.where();
      if (at) return at;
      holders.delete(owner);
      working.delete(owner);
    }
    return null;
  }

  function run(win: BrowserWindow, script: string) {
    void bestEffort(
      "move Mercury's pointer",
      ready.then(() => win.webContents.executeJavaScript(script)),
    );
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
    pointing = false;
    // A frame that cannot be drawn must never stop the work.
    ready = win.loadURL(actingOverlayUrl()).then(
      () => {
        if (overlay !== win || win.isDestroyed()) return;
        win.showInactive();
        for (const holder of holders.values()) holder.raise();
      },
      (error) => getLogger().warn("The working frame could not be drawn", { error }),
    );
  }

  /** A slow safety net for a task that was lost, or an owner that went without saying. */
  function watch() {
    clearTimeout(lost);
    lost = setTimeout(() => {
      working.clear();
      update();
    }, LOST_AFTER_MS);
  }

  /** Brings the window in line with who holds it and whether work runs. */
  function update() {
    const on = home();
    // No new window while quitting: it would hold the quit back.
    if (!on || desktop.quitting) return off();
    // While it works, the frame stays with the pointer.
    if (!working.size || !overlay) show(on);
    if (!working.size && pointing) {
      pointing = false;
      run(overlay!, "rest()");
    }
    watch();
  }

  return {
    /** The frame is up for this owner until it is released, or `where` says it is gone. */
    hold(owner: Owner, holder: Holder) {
      holders.set(owner, holder);
      update();
    },
    release(owner: Owner) {
      holders.delete(owner);
      working.delete(owner);
      update();
    },
    /** Whether this owner's work is running. Without a frame up, there is nothing to show. */
    work(owner: Owner, active: boolean) {
      if (active) working.add(owner);
      else working.delete(owner);
      update();
    },
    update,
    /** A spot Mercury clicks or types at, in the screen driver's own coordinates. */
    point(spot: { x: number; y: number }, click: boolean) {
      if (!overlay || !working.size) return;
      // The Windows driver counts physical pixels; everything here counts scaled ones.
      const at = platform === "win32" ? screen.screenToDipPoint(spot) : spot;
      show(screen.getDisplayNearestPoint(at));
      watch();
      pointing = true;
      const x = Math.round(at.x - display!.bounds.x);
      const y = Math.round(at.y - display!.bounds.y);
      run(overlay, `mercury(${x},${y},${click})`);
    },
  };
}

export type ActingOverlay = ReturnType<typeof createActingOverlay>;
