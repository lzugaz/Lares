import { existsSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { UpdaterEnvironment } from "./auto-update.js";
import { installedBundleVersion } from "./installed-version.js";

/** What this install lets the updater do. */
export function readUpdaterEnvironment(): UpdaterEnvironment {
  const fromStore = process.windowsStore === true;
  return {
    // A `--dir` build has no update feed to read.
    packaged:
      app.isPackaged &&
      (fromStore || existsSync(path.join(process.resourcesPath, "app-update.yml"))),
    store: fromStore,
    version: app.getVersion(),
    disabled: process.env.LARES_DISABLE_AUTO_UPDATE === "1",
    installedVersion: process.platform === "darwin" ? installedBundleVersion : undefined,
  };
}
