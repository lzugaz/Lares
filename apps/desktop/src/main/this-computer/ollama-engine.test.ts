import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunDocker } from "./docker-cli.js";
import { DownloadError } from "./mac-runtime.js";
import type { SpawnProcess } from "./native-stack-processes.js";
import type { EngineProgress, OllamaEngineDeps } from "./ollama-engine.js";
import {
  ENGINE_DOWNLOAD_NAME,
  engineAnswers,
  installOllama,
  managedEngineEnv,
  OLLAMA_DIRECTORY,
  OLLAMA_DOWNLOAD,
  OllamaEngine,
} from "./ollama-engine.js";

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: string | null = null;
  readonly signals: string[] = [];
  constructor(
    readonly pid: number,
    readonly env: Record<string, string>,
  ) {
    super();
  }
  kill(signal = "SIGTERM") {
    this.signals.push(signal);
    this.exit();
    return true;
  }
  exit() {
    if (this.exitCode !== null) return;
    this.exitCode = 0;
    queueMicrotask(() => this.emit("exit", 0, null));
  }
}

const archive = new TextEncoder().encode("pretend archive");
const pinned = {
  url: "https://example.test/ollama-darwin.tgz",
  sha256: createHash("sha256").update(archive).digest("hex"),
  size: archive.length,
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "lares-engine-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

/** Fake tar: "unpacks" an `ollama` file into the directory named after -C. */
const run: RunDocker = async (_binary, args) => {
  await writeFile(path.join(args[args.indexOf("-C") + 1]!, "ollama"), "binary");
  return { code: 0, stdout: "", stderr: "" };
};

function setup(overrides: { answering?: boolean; archiveBody?: Uint8Array } = {}) {
  const state = { answering: overrides.answering ?? false, downloads: 0 };
  const children: FakeChild[] = [];
  const spawn: SpawnProcess = (_command, _args, options) => {
    const child = new FakeChild(100 + children.length, options.env);
    children.push(child);
    // The engine answers once its process is up.
    state.answering = true;
    return child as never;
  };
  const fetch: OllamaEngineDeps["fetch"] = async (url) => {
    if (url.endsWith("/api/version")) {
      return state.answering
        ? new Response(JSON.stringify({ version: "0.0.0" }))
        : new Response("no", { status: 503 });
    }
    state.downloads += 1;
    return new Response(overrides.archiveBody ?? archive);
  };
  const deps: OllamaEngineDeps = {
    dir,
    logDir: path.join(dir, "logs"),
    runDir: path.join(dir, "run"),
    run,
    fetch,
    env: { HOME: "/home/test", SECRET_TOKEN: "x", OLLAMA_MODELS: "/elsewhere" },
    spawn,
    sleep: async () => undefined,
    pinned,
  };
  const events: string[] = [];
  const progress: EngineProgress = {
    signal: new AbortController().signal,
    onDownload: () => events.push("download"),
    onBytes: (name, bytes, total) => events.push(`${name} ${bytes}/${total}`),
    onLine: (line) => events.push(line),
  };
  return { state, children, deps, progress, events };
}

describe("pinned release", () => {
  it("is pinned by version, size and sha-256", () => {
    expect(OLLAMA_DOWNLOAD.url).toContain(`/v${OLLAMA_DIRECTORY.replace("ollama-", "")}/`);
    expect(OLLAMA_DOWNLOAD.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(OLLAMA_DOWNLOAD.size).toBeGreaterThan(0);
  });

  it("refuses an archive that does not match its pin, before unpacking", async () => {
    const { deps } = setup({ archiveBody: new TextEncoder().encode("something else!") });
    const unpacked = vi.fn(run);
    await expect(
      installOllama(
        {
          dir,
          run: unpacked,
          fetch: deps.fetch,
          env: {},
          signal: new AbortController().signal,
          onBytes: () => undefined,
          onLine: () => undefined,
        },
        pinned,
      ),
    ).rejects.toBeInstanceOf(DownloadError);
    expect(unpacked).not.toHaveBeenCalled();
  });
});

describe("OllamaEngine", () => {
  it("uses an engine that already answers and starts nothing", async () => {
    const { deps, children, state, progress, events } = setup({ answering: true });
    const engine = new OllamaEngine(deps);
    await engine.ensure(progress);
    expect(state.downloads).toBe(0);
    expect(children).toHaveLength(0);
    expect(events).toEqual([]);
    expect(engine.alive()).toBe(false);
  });

  it("downloads, runs on loopback with a clean environment, and stops its process", async () => {
    const { deps, children, state, progress, events } = setup();
    const engine = new OllamaEngine(deps);
    await engine.ensure(progress);
    expect(state.downloads).toBe(1);
    expect(events[0]).toBe("download");
    expect(events).toContain(`${ENGINE_DOWNLOAD_NAME} 0/${pinned.size}`);
    expect(children).toHaveLength(1);
    expect(children[0]!.env).toEqual({
      HOME: "/home/test",
      OLLAMA_HOST: "127.0.0.1:11434",
      OLLAMA_FLASH_ATTENTION: "1",
      OLLAMA_KV_CACHE_TYPE: "q8_0",
      OLLAMA_KEEP_ALIVE: "-1",
    });
    expect(await readFile(path.join(dir, OLLAMA_DIRECTORY, "ollama"), "utf8")).toBe("binary");
    expect(engine.alive()).toBe(true);

    // A second call finds it answering and does not start another.
    await engine.ensure(progress);
    expect(children).toHaveLength(1);

    await engine.stop();
    expect(children[0]!.signals).toEqual(["SIGTERM"]);
    expect(engine.alive()).toBe(false);
  });

  it("restarts the process if it dies while wanted, and not after stop", async () => {
    vi.useFakeTimers();
    const { deps, children, progress } = setup();
    const engine = new OllamaEngine(deps);
    await engine.ensure(progress);
    children[0]!.exit();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(children).toHaveLength(2);
    await engine.stop();
    children[1]!.exit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(children).toHaveLength(2);
  });

  it("reports a failed download and lets the stack carry on", async () => {
    const { deps, children, progress, events } = setup({
      archiveBody: new TextEncoder().encode("something else!"),
    });
    const engine = new OllamaEngine(deps);
    await engine.ensure(progress);
    expect(children).toHaveLength(0);
    expect(events.at(-1)).toContain("The model engine could not be started");
  });
});

describe("engineAnswers", () => {
  it("needs a version in the answer", async () => {
    const signal = new AbortController().signal;
    expect(await engineAnswers(async () => new Response("{}"), signal)).toBe(false);
    expect(await engineAnswers(async () => new Response('{"version":"1"}'), signal)).toBe(true);
    expect(
      await engineAnswers(async () => {
        throw new Error("refused");
      }, signal),
    ).toBe(false);
  });
});

describe("managedEngineEnv", () => {
  const engine = (alive: boolean) => ({ alive: () => alive, ensure: vi.fn(), stop: vi.fn() });

  it("tells the server about the 8-bit cache only for an engine this app runs", () => {
    const q8 = { LARES_LOCAL_MODELS_KV_CACHE_TYPE: "q8_0" };
    expect(managedEngineEnv(engine(true), new Map())).toEqual(q8);
    expect(managedEngineEnv(engine(false), new Map())).toEqual({});
    expect(managedEngineEnv(undefined, new Map())).toEqual({});
    expect(
      managedEngineEnv(engine(true), new Map([["LARES_LOCAL_MODELS_URL", "http://gpu:11434/v1"]])),
    ).toEqual({});
  });
});
