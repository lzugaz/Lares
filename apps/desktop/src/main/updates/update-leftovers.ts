// What an update leaves on disk once the new version is the one running. Only files the update
// itself wrote, by name. A file that is still held goes at a later start.
import { existsSync } from "node:fs";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { bestEffort } from "@lares/logging";
import { app } from "electron";
import { versionAtLeast } from "../this-computer/mac-runtime.js";

/** A staging folder this young could still be in the hands of the script that installs it. */
const STAGING_SETTLE_MS = 60 * 60_000;

const absentIsEmpty = (error: unknown) => {
  if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
  throw error;
};

/**
 * Windows: the downloaded installer stays in `pending` after it ran. The installer keeps its own
 * copy beside it (`installer.exe`), which is what the next update's partial download reads, so the
 * downloaded one only goes while that copy is there. A newer one waiting to install stays.
 */
export async function removeInstalledDownload(cacheDir: string, version: string): Promise<void> {
  const pending = path.join(cacheDir, "pending");
  const info = path.join(pending, "update-info.json");
  const text = await readFile(info, "utf8").catch(absentIsEmpty);
  if (text === "" || !existsSync(path.join(cacheDir, "installer.exe"))) return;
  const { fileName } = JSON.parse(text) as { fileName?: unknown };
  if (typeof fileName !== "string" || path.basename(fileName) !== fileName) return;
  const downloaded = /-(\d+\.\d+\.\d+)\.exe$/.exec(fileName)?.[1];
  if (downloaded === undefined || !versionAtLeast(version, downloaded)) return;
  await rm(path.join(pending, fileName), { force: true });
  await rm(info, { force: true });
}

/** macOS: a download the app never got to install, say after a crash. */
export async function removeStaleStaging(tempRoot: string, now: number): Promise<void> {
  const entries = await readdir(tempRoot).catch(() => [] as string[]);
  for (const entry of entries) {
    if (!entry.startsWith("lares-update-")) continue;
    const directory = path.join(tempRoot, entry);
    if (now - (await stat(directory)).mtimeMs < STAGING_SETTLE_MS) continue;
    await rm(directory, { recursive: true, force: true });
  }
}

/** The name electron-builder wrote into the installed app for its download folder. */
export async function updaterCacheName(resourcesPath: string): Promise<string | undefined> {
  const config = await readFile(path.join(resourcesPath, "app-update.yml"), "utf8").catch(
    absentIsEmpty,
  );
  return /^updaterCacheDirName:\s*['"]?([\w.-]+?)['"]?\s*$/m.exec(config)?.[1];
}

async function tidyWindows(version: string) {
  // The Windows installer moves an old app it could not uninstall here and leaves it.
  await rm(`${path.dirname(process.execPath)}.replaced`, { recursive: true, force: true });
  const name = await updaterCacheName(process.resourcesPath);
  const local = process.env.LOCALAPPDATA;
  if (name && local) await removeInstalledDownload(path.join(local, name), version);
}

export function removeUpdateLeftovers(environment: {
  packaged: boolean;
  store?: boolean;
  version: string;
}): Promise<void> {
  if (!environment.packaged || environment.store) return Promise.resolve();
  if (process.platform === "win32")
    return bestEffort("remove update leftovers", tidyWindows(environment.version));
  if (process.platform === "darwin")
    return bestEffort(
      "remove update leftovers",
      removeStaleStaging(path.join(app.getPath("temp"), "lares-updates"), Date.now()),
    );
  return Promise.resolve();
}
