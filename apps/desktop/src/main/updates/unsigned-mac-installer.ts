import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { app, net } from "electron";
import type { SelfInstaller } from "./auto-update.js";
import type { StagedUpdate } from "./unsigned-mac-install.js";
import { installStaged, plistString, stageUpdate } from "./unsigned-mac-install.js";

const execFileAsync = promisify(execFile);

function runningBundleId(): string {
  const plist = readFileSync(path.resolve(app.getPath("exe"), "../../Info.plist"), "utf8");
  const id = plistString(plist, "CFBundleIdentifier");
  if (id === null) throw new Error("The running app has no bundle identifier.");
  return id;
}

/** Installs updates for the unsigned Mac app without Squirrel.Mac. */
export function createUnsignedMacInstaller(): SelfInstaller {
  let staged: StagedUpdate | null = null;
  return {
    async stage(update, onProgress) {
      const previous = staged;
      staged = null;
      if (previous !== null) await rm(previous.stageDir, { recursive: true, force: true });
      staged = await stageUpdate(
        update,
        {
          fetch: (url) => net.fetch(url, { bypassCustomProtocolHandlers: true }),
          run: async (file, args) => {
            await execFileAsync(file, args);
          },
          tempRoot: path.join(app.getPath("temp"), "lares-updates"),
          bundleId: runningBundleId(),
        },
        onProgress,
      );
    },
    async install(options) {
      if (staged === null) throw new Error("No update is staged.");
      await installStaged(staged, options, {
        executable: app.getPath("exe"),
        pid: process.pid,
        uid: process.getuid?.() ?? 0,
        quit: () => app.quit(),
        spawnDetached: (file, args) => {
          spawn(file, args, { detached: true, stdio: "ignore" }).unref();
        },
        runOsascript: async (args) => {
          await execFileAsync("/usr/bin/osascript", args);
        },
      });
    },
  };
}
