import os from "node:os";
import path from "node:path";
import { bestEffort } from "@lares/logging";
import { app, dialog, powerMonitor, powerSaveBlocker } from "electron";
import { desktop } from "../../desktop-state.js";
import { t } from "../../i18n.js";
import { handleIpc } from "../../ipc/ipc.js";
import { createAlwaysOn } from "./always-on.js";
import { hasLid } from "./lid-present.js";
import { createLidSetting } from "./lid-setting.js";
import { createBlockerHold, createWindowsHold } from "./power-hold.js";
import { createStartAtSignIn } from "./start-at-sign-in.js";
import { runWindowsTool } from "./windows-tools.js";

/** A safety sweep for what no event reports, such as a switched power plan. */
const SWEEP_MS = 5 * 60_000;

function systemStartAtSignIn() {
  return createStartAtSignIn({
    platform: process.platform,
    app,
    windowsStore: process.windowsStore === true,
    // An AppImage runs from a temporary mount; its own file is the thing to start.
    execPath: process.env.APPIMAGE ?? process.execPath,
    configDir: process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
  });
}

export function registerAlwaysOn(userDataDir: string) {
  const listeners = new Set<() => void>();
  const alwaysOn = createAlwaysOn({
    dir: userDataDir,
    runsHere: () => desktop.currentSetup?.mode === "new",
    hold: process.platform === "win32" ? createWindowsHold() : createBlockerHold(powerSaveBlocker),
    signIn: systemStartAtSignIn(),
    // A Store package has no uninstaller that could put the setting back.
    lid:
      process.platform === "win32" && !process.windowsStore
        ? createLidSetting(runWindowsTool)
        : null,
    hasLid: () => hasLid(process.platform, runWindowsTool),
    onBattery: () => powerMonitor.isOnBatteryPower(),
    confirm: async () => {
      const options: Electron.MessageBoxOptions = {
        type: "question",
        message: t("Keep this computer on?"),
        detail: t(
          "It will stay awake with the lid closed while plugged in. Turning Always on off puts that Windows setting back.",
        ),
        buttons: [t("Turn On"), t("Cancel")],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      };
      const win = desktop.mainWindow;
      const { response } = await (win && !win.isDestroyed() && win.isVisible()
        ? dialog.showMessageBox(win, options)
        : dialog.showMessageBox(options));
      return response === 0;
    },
    changed: () => {
      const win = desktop.mainWindow;
      if (win && !win.isDestroyed()) win.webContents.send("desktop.alwaysOn.changed");
      for (const listener of listeners) listener();
    },
  });
  const refresh = () => void bestEffort("check Always on", alwaysOn.refresh());
  powerMonitor.on("on-ac", refresh);
  powerMonitor.on("on-battery", refresh);
  powerMonitor.on("resume", refresh);
  powerMonitor.on("unlock-screen", refresh);
  setInterval(refresh, SWEEP_MS).unref();
  refresh();
  handleIpc("desktop.alwaysOn.state", () => alwaysOn.state());
  handleIpc("desktop.alwaysOn.update", (_event, enabled) =>
    typeof enabled === "boolean" ? alwaysOn.set(enabled) : null,
  );
  desktop.alwaysOn = {
    ...alwaysOn,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return desktop.alwaysOn;
}
