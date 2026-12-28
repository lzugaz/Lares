import type { HostScreen } from "@lares/adapters/host-screen";
import type { DesktopSetup } from "@lares/contracts";
import type { BrowserWindow, WebContents } from "electron";
import type { UserDeviceAccess } from "./devices/user-device.js";
import type { AlwaysOn } from "./system/always-on/always-on.js";
import type { prepareHostComputer } from "./this-computer/host-computer.js";
import type { StackController } from "./this-computer/local-stack.js";
import type { DesktopUpdateController } from "./updates/auto-update.js";
import type { AppTarget } from "./windows/app-frame.js";

export const desktop = {
  mainWindow: null,
  replacedAppWindow: null,
  setupWindow: null,
  pageAppWindow: null,
  askScreenWindow: null,
  liveWindow: null,
  currentSetup: null,
  savedServers: [] as DesktopSetup[],
  currentTargetUrl: null,
  setupError: null,
  quitting: false,
  warmWindowTimer: undefined,
  // Number of short-lived hidden probe windows currently alive. On Windows/Linux,
  // destroying the last window fires "window-all-closed" -> app.quit(); a probe
  // that runs before the first real window exists must not count as "all closed".
  liveProbeWindows: 0,
  launchUpdateCheckScheduled: false,
  hostComputer: undefined,
  hostScreen: undefined,
  userDevices: undefined,
  alwaysOn: undefined,
} as {
  mainWindow: BrowserWindow | null;
  /**
   * The app window a server switch is replacing, from the moment the next window takes its
   * place until the switch is committed (this window is destroyed) or abandoned (it is the
   * app window again).
   */
  replacedAppWindow: BrowserWindow | null;
  setupWindow: BrowserWindow | null;
  /** In an installed page app, its one window. */
  pageAppWindow: BrowserWindow | null;
  /** The floating box the Mercury shortcut opens. */
  askScreenWindow: BrowserWindow | null;
  /** The floating Live bar, while it is open. */
  liveWindow: BrowserWindow | null;
  currentSetup: DesktopSetup | null;
  /** Servers used before the current one, most recent first, for the app menu to switch back to. */
  savedServers: DesktopSetup[];
  currentTargetUrl: string | null;
  setupError: string | null;
  quitting: boolean;
  warmWindowTimer: NodeJS.Timeout | undefined;
  liveProbeWindows: number;
  /** Created once the app's language is known, so its first message is in it. */
  desktopUpdater: DesktopUpdateController;
  launchUpdateCheckScheduled: boolean;
  localStack: StackController;
  hostComputer: Awaited<ReturnType<typeof prepareHostComputer>> | undefined;
  /** This computer's screen driver, where there is one. */
  hostScreen: HostScreen | undefined;
  userDevices: UserDeviceAccess | undefined;
  alwaysOn: (AlwaysOn & { subscribe: (listener: () => void) => () => void }) | undefined;
};

export const appWindowTargets = new WeakMap<BrowserWindow, string>();

function appTarget(win: BrowserWindow | null): AppTarget | null {
  if (win === null || win.isDestroyed()) return null;
  const url = appWindowTargets.get(win);
  return url === undefined ? null : { webContents: win.webContents, url };
}

/** The app window and the server it was opened for. */
export function permissionTarget(): AppTarget | null {
  return appTarget(desktop.mainWindow);
}

/** The floating Mercury box and the server it was opened for. */
export function askScreenTarget(): AppTarget | null {
  return appTarget(desktop.askScreenWindow);
}

/** The floating Live bar and the server it was opened for. */
export function liveTarget(): AppTarget | null {
  return appTarget(desktop.liveWindow);
}

/** The floating window with this page: the box or the Live bar. */
export function floatingTarget(contents: WebContents): AppTarget | null {
  return (
    [askScreenTarget(), liveTarget()].find((target) => target?.webContents === contents) ?? null
  );
}

/** The window a server switch is replacing and the server it was opened for; null outside a switch. */
export function replacedAppTarget(): AppTarget | null {
  return appTarget(desktop.replacedAppWindow);
}
