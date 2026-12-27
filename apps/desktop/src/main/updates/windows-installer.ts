import { spawn } from "node:child_process";
import path from "node:path";
import { shell } from "electron";
import type { InstallerStart } from "./auto-update.js";

/** Long enough for a refused installer to have gone again; a working one closes Lares by itself. */
const INSTALLER_SETTLE_MS = 1_500;

/** Windows did not let the installer run, so Lares has to stay open. */
export class InstallerBlockedError extends Error {
  constructor(reason: string) {
    super(`Windows did not start the update installer: ${reason}`);
    this.name = "InstallerBlockedError";
  }
}

interface InstallerLauncher {
  /** Resolves once the program has kept running for a moment; rejects when it did not start. */
  run: (file: string, args: string[], cwd: string) => Promise<void>;
  /** Opens the file as a double click would, with whatever Windows asks. Returns what went wrong. */
  open: (file: string) => Promise<string>;
}

const systemLauncher: InstallerLauncher = {
  run: (file, args, cwd) =>
    new Promise((resolve, reject) => {
      const child = spawn(file, args, { cwd, detached: true, stdio: "ignore" });
      const settled = setTimeout(resolve, INSTALLER_SETTLE_MS);
      child.once("error", (error) => {
        clearTimeout(settled);
        reject(error);
      });
      child.once("exit", (code) => {
        clearTimeout(settled);
        reject(new Error(`it ended at once with code ${code}`));
      });
      child.unref();
    }),
  open: (file) => shell.openPath(file),
};

/**
 * Starts the downloaded installer and only then lets Lares quit. electron-updater quits in the
 * same breath as it starts the installer, so when Windows refuses to run it (a security prompt, an
 * antivirus, an administrator rule) the app is gone and nothing was installed.
 */
export function createWindowsInstallerStart(
  launcher: InstallerLauncher = systemLauncher,
): InstallerStart {
  return async (file) => {
    try {
      // Not from inside the app's own folder, which the installer has to replace.
      await launcher.run(file, ["--updated", "--force-run"], path.win32.dirname(file));
    } catch {
      const problem = await launcher.open(file);
      if (problem) throw new InstallerBlockedError(problem);
    }
  };
}
