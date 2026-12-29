// Restarting a Docker Desktop whose engine no longer answers, on Windows. Its data disk can stay
// attached inside WSL while the engine comes back ("device or resource busy"), and shutting WSL
// down lets it go. Nothing is deleted, unregistered or reset, and no process of Docker's is
// killed: the bots live on that disk.
import { existsSync } from "node:fs";
import { open, readFile, statfs } from "node:fs/promises";
import path from "node:path";
import { bestEffort } from "@lares/logging";
import type { RunDocker } from "../docker-cli.js";
import { dockerSpawnEnv, launchDockerApp, runDocker } from "../docker-cli.js";
import { defaultSleep } from "../native-stack-processes.js";
import { powershellEnv, windowsDockerHost } from "./windows.js";

/** What Docker Desktop runs as. `com.docker.service` is a Windows service that outlives it. */
const DOCKER_DESKTOP_IMAGES = [
  "Docker Desktop.exe",
  "com.docker.backend.exe",
  "com.docker.build.exe",
];
/** Docker's own WSL distributions; any other is the person's, and may hold unsaved work. */
const DOCKER_DISTRIBUTIONS = new Set(["docker-desktop", "docker-desktop-data"]);
/** How Docker reports the data disk it could not take back. */
const DISK_BUSY = "device or resource busy";
const LOG_TIMESTAMP = /\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\]/g;
const LOG_TAIL_BYTES = 256 * 1024;

const QUERY_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 90_000;
const SHUTDOWN_TIMEOUT_MS = 60_000;
const POLL_INTERVAL_MS = 2_000;
/** How often Windows is asked before giving up: a minute to quit, half that for WSL to empty. */
const QUIT_POLLS = 30;
const WSL_POLLS = 15;

type DockerRestartResult =
  | "restarted"
  /** Docker Desktop would not close; the person has to quit it. */
  | "still-running"
  /** Another WSL distribution runs, so Lares alone does not shut WSL down. */
  | "wsl-in-use"
  /** WSL did not answer or did not empty; only restarting Windows helps. */
  | "wsl-stuck"
  /** WSL is clear, but Docker Desktop could not be started from here. */
  | "not-started"
  | "interrupted";

export interface DockerDesktopControl {
  /** Free bytes on the drive that holds Docker's disk file; null when unknown. */
  freeBytes: () => Promise<number | null>;
  /** True while Docker Desktop has a process, also when Windows cannot be asked. */
  running: () => Promise<boolean>;
  /** True when Docker's own log says, since `since`, that its data disk was still held. */
  diskBusySince: (since: number) => Promise<boolean>;
  /** True only when WSL answers and runs nothing but Docker's own distributions. */
  onlyDockerInWsl: () => Promise<boolean>;
  /** `alone` is a restart nobody asked for: it never shuts down anyone else's WSL. */
  restart: (
    binary: string,
    signal: AbortSignal,
    options: { alone: boolean },
  ) => Promise<DockerRestartResult>;
}

/** The end of Docker's backend log; empty when there is none to read. */
async function readLogTail(file: string): Promise<string> {
  if (!existsSync(file)) return "";
  const handle = await open(file, "r");
  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, LOG_TAIL_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length);
    return buffer.toString("utf8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Free bytes on the drive with Docker's disk file: its default folder, or the one in settings. */
async function readFreeBytes(env: NodeJS.ProcessEnv): Promise<number | null> {
  const { APPDATA: roaming, LOCALAPPDATA: local } = env;
  if (!local) return null;
  const file = roaming && path.win32.join(roaming, "Docker", "settings-store.json");
  const settings =
    file && existsSync(file)
      ? await bestEffort(
          "read Docker's settings",
          readFile(file, "utf8").then(
            (text) => JSON.parse(text) as { CustomWslDistroDir?: unknown },
          ),
        )
      : undefined;
  const custom = settings?.CustomWslDistroDir;
  const folder = typeof custom === "string" && custom !== "" ? custom : local;
  const drive = await bestEffort("read free disk space", statfs(path.win32.parse(folder).root));
  return drive ? drive.bavail * drive.bsize : null;
}

export function dockerDesktopControl(deps: {
  env: NodeJS.ProcessEnv;
  run: RunDocker;
  /** Starts Docker Desktop; resolves to its name, or null. */
  launch: (binary: string) => Promise<string | null>;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  readLog?: (file: string) => Promise<string>;
  freeBytes?: (env: NodeJS.ProcessEnv) => Promise<number | null>;
}): DockerDesktopControl {
  const system32 = path.win32.join(deps.env.SystemRoot ?? "C:\\Windows", "System32");
  const system = (name: string, args: string[], timeoutMs: number) =>
    deps.run(path.win32.join(system32, name), args, {
      cwd: system32,
      env: powershellEnv(deps.env, { WSL_UTF8: "1" }),
      timeoutMs,
    });

  const running = async () => {
    const list = await system("tasklist.exe", ["/FO", "CSV", "/NH"], QUERY_TIMEOUT_MS);
    if (list.code !== 0) return true;
    const names = list.stdout.toLowerCase();
    return DOCKER_DESKTOP_IMAGES.some((image) => names.includes(`"${image.toLowerCase()}"`));
  };

  /** Names of the running distributions; null when WSL does not say. */
  const distributions = async () => {
    const list = await system("wsl.exe", ["--list", "--running", "--quiet"], QUERY_TIMEOUT_MS);
    if (list.code !== 0) return null;
    // An older `wsl.exe` ignores WSL_UTF8 and answers in UTF-16, read here as NULs and a BOM.
    return list.stdout
      .replace(/[\0\uFEFF\uFFFD]/g, "")
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter((name) => name !== "");
  };

  const onlyDockerInWsl = async () =>
    (await distributions())?.every((name) => DOCKER_DISTRIBUTIONS.has(name)) ?? false;

  const until = async (done: () => Promise<boolean>, polls: number, signal: AbortSignal) => {
    for (let poll = 0; poll < polls && !signal.aborted; poll += 1) {
      if (await done()) return true;
      await deps.sleep(POLL_INTERVAL_MS, signal);
    }
    return false;
  };

  return {
    running,
    onlyDockerInWsl,
    freeBytes: () => (deps.freeBytes ?? readFreeBytes)(deps.env),
    diskBusySince: async (since) => {
      const local = deps.env.LOCALAPPDATA;
      if (!local) return false;
      const file = path.win32.join(local, "Docker", "log", "host", "com.docker.backend.exe.log");
      // A log that cannot be read is no proof; only the long wait is left then.
      const read = (deps.readLog ?? readLogTail)(file);
      const log = (await bestEffort("read Docker's log", read)) ?? "";
      const found = log.lastIndexOf(DISK_BUSY);
      if (found === -1) return false;
      const stamp = [...log.slice(0, found).matchAll(LOG_TIMESTAMP)].at(-1)?.[1];
      return stamp !== undefined && Date.parse(stamp) >= since;
    },
    restart: async (binary, signal, { alone }) => {
      if (await running()) {
        // Docker's own command. Where it is missing or fails, the processes below say so. A
        // timeout ends only the command run here, never Docker Desktop.
        await deps.run(binary, ["desktop", "stop"], {
          cwd: system32,
          env: dockerSpawnEnv("win32", deps.env, binary),
          timeoutMs: STOP_TIMEOUT_MS,
          signal,
        });
        const closed = await until(async () => !(await running()), QUIT_POLLS, signal);
        if (signal.aborted) return "interrupted";
        if (!closed) return "still-running";
      }
      if (signal.aborted) return "interrupted";
      // Asked again: a terminal may have opened while Docker closed.
      if (alone && !(await onlyDockerInWsl())) {
        await deps.launch(binary);
        return "wsl-in-use";
      }
      const shutdown = await system("wsl.exe", ["--shutdown"], SHUTDOWN_TIMEOUT_MS);
      if (shutdown.code !== 0) return "wsl-stuck";
      const empty = await until(
        async () => (await distributions())?.length === 0,
        WSL_POLLS,
        signal,
      );
      if (signal.aborted) return "interrupted";
      if (!empty) return "wsl-stuck";
      // Someone may have opened it while WSL shut down.
      if (await running()) return "restarted";
      return (await deps.launch(binary)) === null ? "not-started" : "restarted";
    },
  };
}

/** What This computer's Docker stack, and setup's buttons, ask of the Docker app on this machine. */
export function dockerAppDeps(platform: string, env: NodeJS.ProcessEnv) {
  const launch = (binary: string) => launchDockerApp(platform, binary);
  const desktop =
    platform === "win32"
      ? dockerDesktopControl({ env, run: runDocker, launch, sleep: defaultSleep })
      : undefined;
  return {
    /** Never opens a Docker Desktop that is running, starting or closing. */
    launchDockerApp: async (binary: string) =>
      (await desktop?.running()) ? "Docker Desktop" : launch(binary),
    wslReady: windowsDockerHost(env, runDocker).wslReady,
    dockerDesktop: desktop,
  };
}
