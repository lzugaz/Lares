import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, constants, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { plistVersion } from "./installed-version.js";

/**
 * Self-install for a macOS build that carries no developer certificate: Squirrel.Mac refuses to
 * replace such an app, so the new version is downloaded from the release feed, checked, and
 * swapped in by a small script once the app has quit.
 */

const RELEASE_DOWNLOAD_BASE = "https://github.com/lzugaz/Lares/releases/download";
const MAC_ZIP_NAME = /^[\w.-]+-mac\.zip$/;
const ALLOWED_DOWNLOAD_HOSTS = [
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
];
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;

interface MacZip {
  fileName: string;
  /** Base64 sha512 as written in `latest-mac.yml`. */
  sha512: string;
  size: number | null;
}

/** The `-mac.zip` entry of an update feed payload, or null when it has no usable one. */
export function pickMacZip(info: unknown): MacZip | null {
  if (typeof info !== "object" || info === null || !("files" in info)) return null;
  if (!Array.isArray(info.files)) return null;
  for (const file of info.files as unknown[]) {
    if (typeof file !== "object" || file === null) continue;
    const { url, sha512, size } = file as Record<string, unknown>;
    if (typeof url !== "string" || !MAC_ZIP_NAME.test(url)) continue;
    if (typeof sha512 !== "string" || sha512 === "") continue;
    return { fileName: url, sha512, size: typeof size === "number" && size > 0 ? size : null };
  }
  return null;
}

/** Built from the fixed repository, so a feed cannot point the download anywhere else. */
export function zipDownloadUrl(version: string, fileName: string): string | null {
  if (!VERSION.test(version) || !MAC_ZIP_NAME.test(fileName)) return null;
  return `${RELEASE_DOWNLOAD_BASE}/v${version}/${fileName}`;
}

export function isAllowedDownloadUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && ALLOWED_DOWNLOAD_HOSTS.includes(url.hostname);
  } catch {
    return false;
  }
}

export function sha512Matches(actualBase64: string, expectedBase64: string): boolean {
  return actualBase64 === expectedBase64.trim();
}

export async function fileSha512(file: string): Promise<string> {
  const hash = createHash("sha512");
  await pipeline(createReadStream(file), hash);
  return hash.digest("base64");
}

/** The `.app` directory an executable inside a bundle belongs to, or null outside one. */
export function bundlePathFromExecutable(executable: string): string | null {
  let current = path.resolve(executable);
  while (current !== path.dirname(current)) {
    if (current.endsWith(".app")) return current;
    current = path.dirname(current);
  }
  return null;
}

/** A disk image or a translocated copy is read-only, so there is nothing to replace in place. */
export function isUnreplaceableLocation(bundlePath: string): boolean {
  return bundlePath.includes("/AppTranslocation/") || bundlePath.startsWith("/Volumes/");
}

export function plistString(plist: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`<key>${escaped}</key>\\s*<string>([^<]+)</string>`).exec(plist);
  return match?.[1]?.trim() || null;
}

export class UpdateCancelledError extends Error {
  constructor() {
    super("The update was cancelled.");
  }
}

/** Arguments for the swap script; paths travel as argv, never inside shell text. */
export function swapScriptArgs(input: {
  pid: number;
  bundle: string;
  staged: string;
  aside: string;
  stageDir: string;
  relaunch: boolean;
  uid: number;
}): string[] {
  return [
    String(input.pid),
    input.bundle,
    input.staged,
    input.aside,
    input.stageDir,
    input.relaunch ? "1" : "0",
    String(input.uid),
  ];
}

/**
 * Waits for the app to exit, swaps the bundle (restoring the old one if the move fails), clears
 * quarantine and optionally reopens it. Arguments: pid, bundle, new bundle, aside path, staging
 * dir, relaunch (1/0), uid, and an optional directory for the helper tools.
 */
export const SWAP_SCRIPT = `#!/bin/bash
set -u
PID="$1"; APP="$2"; NEW="$3"; ASIDE="$4"; STAGE="$5"; RELAUNCH="$6"; UID_ARG="$7"
BIN="\${8:-/usr/bin}"

launch() {
  [ "$RELAUNCH" = "1" ] || return 0
  if [ "$("$BIN/id" -u)" = "0" ] && [ "$UID_ARG" != "0" ]; then
    /bin/launchctl asuser "$UID_ARG" /usr/bin/sudo -u "#$UID_ARG" "$BIN/open" "$APP"
  else
    "$BIN/open" "$APP"
  fi
}

waited=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.2
  waited=$((waited + 1))
  if [ "$waited" -gt 300 ]; then exit 1; fi
done

if ! mv -- "$APP" "$ASIDE"; then
  launch
  exit 1
fi
if ! mv -- "$NEW" "$APP"; then
  [ -e "$APP" ] && rm -rf -- "$APP"
  mv -- "$ASIDE" "$APP"
  launch
  exit 1
fi
rm -rf -- "$ASIDE"
"$BIN/xattr" -dr com.apple.quarantine "$APP" 2>/dev/null || true
rm -rf -- "$STAGE"
launch
exit 0
`;

/** AppleScript that runs its arguments, each quoted, as an administrator and returns at once. */
const ADMIN_OSASCRIPT = [
  "on run argv",
  'set cmd to "/bin/bash"',
  "repeat with item_ in argv",
  'set cmd to cmd & " " & quoted form of (item_ as text)',
  "end repeat",
  'do shell script (cmd & " >/dev/null 2>&1 &") with administrator privileges',
  "end run",
];

/**
 * Bash argv that runs the swap script from memory, so no file the user can write is ever run,
 * least of all as an administrator.
 */
export function swapCommand(scriptArgs: string[]): string[] {
  return ["-c", SWAP_SCRIPT, "lares-update", ...scriptArgs];
}

export function adminOsascriptArgs(scriptArgs: string[]): string[] {
  return [...ADMIN_OSASCRIPT.flatMap((line) => ["-e", line]), ...swapCommand(scriptArgs)];
}

interface StageDeps {
  fetch: (url: string) => Promise<Response>;
  /** Runs a program with argv only, resolving when it exits cleanly. */
  run: (file: string, args: string[]) => Promise<void>;
  tempRoot: string;
  /** The bundle id of the running app. */
  bundleId: string;
}

export interface StagedUpdate {
  stageDir: string;
  appPath: string;
}

/** Downloads, verifies and unpacks the update; the result is only ever moved into place later. */
export async function stageUpdate(
  update: { version: string; info: unknown },
  deps: StageDeps,
  onProgress: (percent: number) => void,
): Promise<StagedUpdate> {
  const zip = pickMacZip(update.info);
  const url = zip === null ? null : zipDownloadUrl(update.version, zip.fileName);
  if (zip === null || url === null) throw new Error("The update feed has no installable file.");
  await mkdir(deps.tempRoot, { recursive: true });
  const stageDir = await mkdtemp(path.join(deps.tempRoot, "lares-update-"));
  try {
    const file = path.join(stageDir, "update.zip");
    await download(url, file, zip.size, deps, onProgress);
    // Nothing is unpacked before the whole file matches the feed.
    if (!sha512Matches(await fileSha512(file), zip.sha512)) {
      throw new Error("The downloaded update signature did not match.");
    }
    const unpacked = path.join(stageDir, "unpacked");
    await mkdir(unpacked);
    await deps.run("/usr/bin/ditto", ["-x", "-k", file, unpacked]);
    await rm(file, { force: true });
    const apps = (await readdir(unpacked)).filter((name) => name.endsWith(".app"));
    if (apps.length !== 1 || apps[0] === undefined) {
      throw new Error("The downloaded update signature check found an unexpected layout.");
    }
    const appPath = path.join(unpacked, apps[0]);
    const plist = await readFile(path.join(appPath, "Contents", "Info.plist"), "utf8");
    if (
      plistString(plist, "CFBundleIdentifier") !== deps.bundleId ||
      plistVersion(plist) !== update.version
    ) {
      throw new Error("The downloaded update signature does not match this app.");
    }
    return { stageDir, appPath };
  } catch (error) {
    await rm(stageDir, { recursive: true, force: true });
    throw error;
  }
}

async function download(
  url: string,
  file: string,
  expectedSize: number | null,
  deps: StageDeps,
  onProgress: (percent: number) => void,
) {
  const response = await deps.fetch(url);
  if (!response.ok || response.body === null) throw new Error("The update download failed.");
  if (response.url !== "" && !isAllowedDownloadUrl(response.url)) {
    throw new Error("The update download left the release host.");
  }
  const header = Number(response.headers.get("content-length"));
  const total = Number.isFinite(header) && header > 0 ? header : expectedSize;
  let received = 0;
  let last = -1;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (total !== null) {
        const percent = Math.min(99, Math.floor((received / total) * 100));
        if (percent !== last) {
          last = percent;
          onProgress(percent);
        }
      }
      callback(null, chunk);
    },
  });
  await pipeline(
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
    counter,
    createWriteStream(file, { mode: 0o600 }),
  );
  if (expectedSize !== null && received !== expectedSize) {
    throw new Error("The update download was incomplete.");
  }
}

interface InstallDeps {
  executable: string;
  pid: number;
  uid: number;
  quit: () => void;
  /** Starts the script detached from this process. */
  spawnDetached: (file: string, args: string[]) => void;
  /** Runs `osascript` with argv only; rejects with the exit text on failure. */
  runOsascript: (args: string[]) => Promise<void>;
}

export async function installStaged(
  staged: StagedUpdate,
  options: { relaunch: boolean; quit: boolean },
  deps: InstallDeps,
): Promise<void> {
  const bundle = bundlePathFromExecutable(deps.executable);
  if (bundle === null) throw new Error("The running app is not an app bundle.");
  if (isUnreplaceableLocation(bundle))
    throw new Error("Cannot replace an app on a read-only volume.");
  const args = swapScriptArgs({
    pid: deps.pid,
    bundle,
    staged: staged.appPath,
    aside: `${bundle}.lares-old-${deps.pid}`,
    stageDir: staged.stageDir,
    relaunch: options.relaunch,
    uid: deps.uid,
  });
  const writable = (await canWrite(path.dirname(bundle))) && (await canWrite(bundle));
  if (writable) {
    deps.spawnDetached("/bin/bash", swapCommand(args));
  } else {
    // The prompt runs before the app quits; a refusal leaves the app running.
    try {
      await deps.runOsascript(adminOsascriptArgs(args));
    } catch (error) {
      if (isOsascriptCancel(error)) throw new UpdateCancelledError();
      throw error;
    }
  }
  if (options.quit) deps.quit();
}

async function canWrite(target: string) {
  try {
    await access(target, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** True when macOS reports the person dismissed the administrator prompt. */
export function isOsascriptCancel(error: unknown): boolean {
  const text =
    error instanceof Error ? `${error.message} ${(error as { stderr?: string }).stderr ?? ""}` : "";
  return text.includes("-128") || text.toLowerCase().includes("user canceled");
}
