// The Microsoft Store build keeps its data outside AppData. Windows keeps what a Store app adds
// there in a private folder and deletes it on uninstall, and Lares's data holds the key to
// everything in the Docker volumes (`stack/.env`). The two Windows builds share those volumes,
// so whichever opens second takes over the other's data.
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

/** In the person's home folder, which uninstalling a Store app leaves alone. */
export const STORE_DATA_FOLDER = ".lares-desktop";

/** Chromium rebuilds these, and the screen driver is part of the Store package. */
const REBUILT = new Set(
  [
    "Cache",
    "Code Cache",
    "GPUCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    "GrShaderCache",
    "ShaderCache",
    "Crashpad",
    "logs",
  ].map((name) => name.toLowerCase()),
);
const LOCK_FILES = new Set(["lockfile", "singletonlock", "singletoncookie", "singletonsocket"]);

/**
 * Whether a path inside the data folder is left behind. Only Chromium's own places are matched,
 * so a bot's folder that happens to be called "Cache" is still copied.
 */
function leftBehind(parts: readonly string[]) {
  const [first = "", second] = parts.map((part) => part.toLowerCase());
  const name = parts.at(-1)!.toLowerCase();
  if (parts.length === 1)
    return REBUILT.has(name) || LOCK_FILES.has(name) || name === "screen-driver";
  // Each saved session has caches of its own: Partitions/<name>/Cache.
  return parts.length === 3 && first === "partitions" && second !== undefined && REBUILT.has(name);
}

interface Copy {
  source: string;
  /** Where the data ends up, which is what a link into it must name. */
  target: string;
  copyFile: (from: string, to: string) => void;
}

function copyTree(copy: Copy, source: string, staging: string, parts: string[]) {
  mkdirSync(staging, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const next = [...parts, entry.name];
    if (leftBehind(next)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(staging, entry.name);
    if (entry.isDirectory()) copyTree(copy, from, to, next);
    else if (entry.isFile()) copy.copyFile(from, to);
    else if (entry.isSymbolicLink()) copyLink(copy, from, to);
    // Sockets and pipes belong to a running process and hold nothing.
  }
}

/** A link into the data folder follows the copy. One Windows will not make again is left out. */
function copyLink(copy: Copy, from: string, to: string) {
  const pointsAt = path.resolve(path.dirname(from), readlinkSync(from));
  const inside = path.relative(copy.source, pointsAt);
  const moved =
    inside.startsWith("..") || path.isAbsolute(inside) ? pointsAt : path.join(copy.target, inside);
  let folder = false;
  try {
    folder = statSync(from).isDirectory();
  } catch {
    // A link to something that is gone is copied as it is.
  }
  try {
    symlinkSync(moved, to, folder ? "junction" : "file");
  } catch (error) {
    console.warn(`Left out a link Windows would not copy: ${from}`, error);
  }
}

/** The staging folder is renamed to the real name only when everything is in it. */
const STAGING_MARK = ".copying-";

function removeAbandonedCopies(target: string) {
  const parent = path.dirname(target);
  const prefix = `${path.basename(target)}${STAGING_MARK}`;
  for (const name of readdirSync(parent)) {
    if (!name.startsWith(prefix)) continue;
    const pid = Number(name.slice(prefix.length));
    if (pid !== process.pid && processAlive(pid)) continue;
    rmSync(path.join(parent, name), { recursive: true, force: true });
  }
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Antivirus briefly holds new files open, which refuses a rename of their folder. */
function renameWhenFree(from: string, to: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return renameSync(from, to);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 50 || (code !== "EPERM" && code !== "EACCES" && code !== "EBUSY")) throw error;
      // This runs before Electron is ready, where nothing else is waiting for the thread.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
}

/**
 * Copies `source` beside `target` and hands the complete copy to `place`. Nothing is ever
 * written to `source`. Throws when something could not be copied, leaving nothing behind.
 */
function stageCopy(
  source: string,
  target: string,
  copyFile: Copy["copyFile"],
  place: (staging: string) => "kept" | "copied",
) {
  removeAbandonedCopies(target);
  const staging = `${target}${STAGING_MARK}${process.pid}`;
  try {
    copyTree({ source, target, copyFile }, source, staging, []);
    return place(staging);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * On the first start, brings the normal app's data over to `target`. An existing `target` is
 * never touched, and `target` appears only once complete.
 */
export function bringDataOver(
  source: string,
  target: string,
  copyFile: Copy["copyFile"] = copyFileSync,
): "kept" | "copied" | "fresh" {
  if (existsSync(target)) return "kept";
  if (!existsSync(source)) return "fresh";
  return stageCopy(source, target, copyFile, (staging) => {
    // Another start of this app may have finished first; its copy stands.
    if (existsSync(target)) return "kept";
    renameWhenFree(staging, target);
    return "copied";
  });
}

const holdsKeys = (dataDir: string) => existsSync(path.join(dataDir, "stack", ".env"));

/** Where the normal app's folder goes when the Store copy's data takes its place. */
function setAsideName(dataDir: string) {
  let name = `${dataDir}.before-store-copy`;
  for (let n = 2; existsSync(name); n += 1) name = `${dataDir}.before-store-copy-${n}`;
  return name;
}

/**
 * For the normal app after the Store copy set up this computer: takes that data when only the
 * Store copy holds the keys. The folder it replaces is kept beside it, whole.
 */
export function bringStoreDataBack(
  storeDir: string,
  normalDir: string,
  copyFile: Copy["copyFile"] = copyFileSync,
): "kept" | "copied" {
  if (holdsKeys(normalDir) || !holdsKeys(storeDir)) return "kept";
  return stageCopy(storeDir, normalDir, copyFile, (staging) => {
    const aside = existsSync(normalDir) ? setAsideName(normalDir) : undefined;
    if (aside) renameWhenFree(normalDir, aside);
    try {
      renameWhenFree(staging, normalDir);
    } catch (error) {
      if (aside) renameWhenFree(aside, normalDir);
      throw error;
    }
    return "copied";
  });
}

/** Chromium keeps `lockfile` open for writing by no one else while an app runs on a folder. */
export function inUse(dataDir: string, open: (file: string) => number = openToWrite) {
  const lock = path.join(dataDir, "lockfile");
  if (!existsSync(lock)) return false;
  try {
    closeSync(open(lock));
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EBUSY" || code === "EPERM" || code === "EACCES";
  }
}

const openToWrite = (file: string) => openSync(file, "r+");

export type StoreDataProblem = "other-copy-open" | "copy-failed";

interface WindowsApp {
  isPackaged: boolean;
  commandLine: { hasSwitch(name: string): boolean };
  getPath(name: "home" | "userData"): string;
  setPath(name: "userData", value: string): void;
}

interface Host {
  platform: NodeJS.Platform;
  store: boolean;
}

const thisHost = (): Host => ({ platform: process.platform, store: Boolean(process.windowsStore) });

/**
 * Settles which data this start uses. Must run before anything reads `userData`. When it cannot,
 * `userData` becomes a throwaway folder and the caller must say why and quit, so that an empty
 * data folder never takes the place of the person's own.
 */
export function useDataFolder(
  app: WindowsApp,
  held = inUse,
  host = thisHost(),
): StoreDataProblem | null {
  if (host.platform !== "win32") return null;
  // A development or test run has a folder of its own.
  if (!host.store && (!app.isPackaged || app.commandLine.hasSwitch("user-data-dir"))) return null;
  const own = app.getPath("userData");
  const storeDir = path.join(app.getPath("home"), STORE_DATA_FOLDER);
  const other = host.store ? own : storeDir;
  let problem: StoreDataProblem = "other-copy-open";
  // Two apps on the same Docker stack would fight over it.
  if (!held(other)) {
    try {
      if (host.store) {
        bringDataOver(own, storeDir);
        app.setPath("userData", storeDir);
      } else if (!held(own)) bringStoreDataBack(storeDir, own); // A running copy has settled it.
      return null;
    } catch (error) {
      console.error("Could not copy the Lares data folder", error);
      problem = "copy-failed";
    }
  }
  app.setPath("userData", mkdtempSync(path.join(os.tmpdir(), "lares-wait-")));
  return problem;
}
