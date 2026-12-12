// The local model engine (Ollama) on a Mac. Models are downloaded and run through it, so the app
// makes sure one answers on this computer: an engine already running is used as it is; otherwise
// a pinned release is downloaded, verified and run as a process the app owns.
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { RunDocker } from "./docker-cli.js";
import type { Fetch, PinnedDownload, RuntimeDeps } from "./mac-runtime.js";
import { INHERITED_ENV, installVersion, RUNTIME_TIMEOUT_MS, runChecked } from "./mac-runtime.js";
import type { ServiceSpec, SpawnProcess } from "./native-stack-processes.js";
import { defaultSleep, Service, spawnProcess } from "./native-stack-processes.js";

// Pinned from the release's own sha256sum.txt; the size and hash were checked against the archive.
const OLLAMA_VERSION = "0.40.21";
export const OLLAMA_DOWNLOAD: PinnedDownload = {
  url: `https://github.com/ollama/ollama/releases/download/v${OLLAMA_VERSION}/ollama-darwin.tgz`,
  sha256: "f6eb3742fafa6ed9bfe337ddcb8047a4fc369bb75f4eb4097761624e19c012ac",
  size: 191_122_583,
};
/** The directory name under the runtime directory; it is kept when old versions are pruned. */
export const OLLAMA_DIRECTORY = `ollama-${OLLAMA_VERSION}`;
/** The key of the engine's download in the setup window's progress. */
export const ENGINE_DOWNLOAD_NAME = "ollama";

const OLLAMA_ADDRESS = "127.0.0.1:11434";
/**
 * Memory savers for the engine this app runs (both read by Ollama's envconfig at the pinned
 * version): flash attention, and an 8-bit context cache that takes about half the memory of the
 * default. The model picker budgets for them only when it knows the engine is ours.
 */
const MEMORY_SAVERS = { OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0" } as const;

/**
 * Keeps a loaded model loaded instead of unloading it after Ollama's default five idle minutes.
 * Unloading drops the engine's prompt cache, so the next message after a pause would make the model
 * read the bot's whole prompt again, which takes minutes on a laptop with a small model.
 */
const KEEP_LOADED = { OLLAMA_KEEP_ALIVE: "-1" } as const;

/**
 * What the server is told about the engine, only when it is the one this app runs (a running
 * process of ours, and no address in `.env` pointing elsewhere), so the model picker budgets for
 * the 8-bit context cache.
 */
export function managedEngineEnv(
  engine: ModelEngine | undefined,
  stackEnv: Map<string, string>,
): Record<string, string> {
  return engine?.alive() && !stackEnv.get("LARES_LOCAL_MODELS_URL")
    ? { LARES_LOCAL_MODELS_KV_CACHE_TYPE: MEMORY_SAVERS.OLLAMA_KV_CACHE_TYPE }
    : {};
}

const START_TIMEOUT_MS = 30_000;
const POLL_MS = 500;
const PROBE_TIMEOUT_MS = 2_000;

export interface EngineProgress {
  signal: AbortSignal;
  /** Called once, when the engine has to be downloaded. */
  onDownload: () => void;
  onBytes: (name: string, bytes: number, total: number) => void;
  onLine: (line: string) => void;
}

/** What a stack controller needs from whatever keeps the model engine running. */
export interface ModelEngine {
  /** Resolves once an engine answers, or after reporting why it could not be had; never throws. */
  ensure: (progress: EngineProgress) => Promise<void>;
  /** True while a process this app started is running. */
  alive: () => boolean;
  stop: () => Promise<void>;
}

export interface OllamaEngineDeps {
  /** `<stack>/runtime`, shared with the server bundle and the computer runtime. */
  dir: string;
  logDir: string;
  runDir: string;
  run: RunDocker;
  fetch: Fetch;
  env: NodeJS.ProcessEnv;
  spawn?: SpawnProcess;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  pinned?: PinnedDownload;
}

/** True when something that speaks for an engine answers on the standard local address. */
export async function engineAnswers(fetch: Fetch, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`http://${OLLAMA_ADDRESS}/api/version`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { version?: unknown };
    return typeof body.version === "string";
  } catch {
    return false;
  }
}

/** Returns the `ollama` binary of the pinned release, downloading and verifying it on first use. */
export async function installOllama(
  deps: RuntimeDeps,
  pinned: PinnedDownload = OLLAMA_DOWNLOAD,
): Promise<string> {
  const root = await installVersion(deps, OLLAMA_DIRECTORY, pinned, (archive, into) =>
    runChecked(deps, "/usr/bin/tar", ["-xzf", archive, "-C", into], RUNTIME_TIMEOUT_MS).then(
      () => undefined,
    ),
  );
  return path.join(root, "ollama");
}

/**
 * Runs `ollama serve` on 127.0.0.1 only. Models stay in the default `~/.ollama`, not under the
 * app's data: they are many gigabytes, an engine the person installs later or already has reuses
 * them, and they survive the app being removed.
 */
export class OllamaEngine implements ModelEngine {
  private service: Service | null = null;
  private wanted = false;
  private pending: Promise<void> | null = null;

  constructor(private readonly deps: OllamaEngineDeps) {}

  alive(): boolean {
    return this.service?.alive ?? false;
  }

  ensure(progress: EngineProgress): Promise<void> {
    this.pending ??= this.start(progress).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async stop(): Promise<void> {
    this.wanted = false;
    const service = this.service;
    this.service = null;
    await service?.stop();
  }

  private async start(progress: EngineProgress): Promise<void> {
    const { signal } = progress;
    try {
      // One already answering, ours included, is used as it is.
      if (await engineAnswers(this.deps.fetch, signal)) return;
      if (this.service === null) await this.launch(progress);
      await this.waitUntilAnswering(this.service, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      await this.stop();
      // The stack runs without it: cloud models need no engine, and setup says when it is missing.
      progress.onLine(
        `The model engine could not be started: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async launch(progress: EngineProgress): Promise<void> {
    const runtime: RuntimeDeps = {
      dir: this.deps.dir,
      run: this.deps.run,
      fetch: this.deps.fetch,
      env: this.env(),
      signal: progress.signal,
      onBytes: (name, bytes, total) =>
        progress.onBytes(name === OLLAMA_DIRECTORY ? ENGINE_DOWNLOAD_NAME : name, bytes, total),
      onLine: progress.onLine,
    };
    progress.onDownload();
    const binary = await installOllama(runtime, this.deps.pinned);
    await mkdir(this.deps.logDir, { recursive: true, mode: 0o700 });
    await mkdir(this.deps.runDir, { recursive: true, mode: 0o700 });
    const spec: ServiceSpec = {
      name: "ollama",
      command: binary,
      args: ["serve"],
      cwd: path.dirname(binary),
      env: this.env(),
      stopSignal: "SIGTERM",
    };
    this.wanted = true;
    this.service = new Service(spec, {
      spawn: this.deps.spawn ?? spawnProcess,
      logDir: this.deps.logDir,
      runDir: this.deps.runDir,
      onCrash: () => this.wanted,
    });
    this.service.start();
  }

  private async waitUntilAnswering(service: Service | null, signal: AbortSignal) {
    const sleep = this.deps.sleep ?? defaultSleep;
    for (let waited = 0; waited < START_TIMEOUT_MS && !signal.aborted; waited += POLL_MS) {
      if (service === null || !service.alive) {
        throw new Error(service?.tail.slice(-3).join("\n") || "ollama exited");
      }
      if (await engineAnswers(this.deps.fetch, signal)) return;
      await sleep(POLL_MS, signal);
    }
    if (signal.aborted) throw new Error("aborted");
    throw new Error("ollama did not answer");
  }

  private env(): Record<string, string> {
    const inherited = INHERITED_ENV.flatMap((name) => {
      const value = this.deps.env[name];
      return value === undefined ? [] : [[name, value] as const];
    });
    return {
      ...Object.fromEntries(inherited),
      OLLAMA_HOST: OLLAMA_ADDRESS,
      ...MEMORY_SAVERS,
      ...KEEP_LOADED,
    };
  }
}

/** Progress reported as the stack's own events, so the setup window shows the engine's download. */
export function engineProgress(
  signal: AbortSignal,
  push: (
    event:
      | { type: "pull-start" }
      | { type: "download"; name: string; bytes: number; total: number }
      | { type: "output"; line: string },
  ) => void,
): EngineProgress {
  return {
    signal,
    onDownload: () => push({ type: "pull-start" }),
    onBytes: (name, bytes, total) => push({ type: "download", name, bytes, total }),
    onLine: (line) => push({ type: "output", line }),
  };
}
