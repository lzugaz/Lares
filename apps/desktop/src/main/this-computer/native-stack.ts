// This computer without Docker: API, worker and web run locally, Postgres and bot computers run
// as VMs through the `local-vm` sandbox provider, driving the same setup state as Docker.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { totalmem } from "node:os";
import path from "node:path";
import type {
  DesktopLocalStackPhase,
  DesktopLocalStackState,
  DesktopUpdateState,
} from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import { t } from "../i18n.js";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";
import { detectedDecisionEnv, layaVm, managesDecisionEngine } from "./decision-engine.js";
import type { RunDocker } from "./docker-cli.js";
import type { DockerImportTarget } from "./docker-move.js";
import type { StackAliasDeps } from "./local-stack.js";
import {
  allocateLoopbackPort,
  ensureStackEnv,
  ensureStackToken,
  initialStackState,
  parseStackEnv,
  portFreeOnLoopback,
  readStackToken,
  STACK_ENV_FILE,
  STACK_ENV_TEMPLATE,
  STACK_HEALTH_TIMEOUT_MS,
  STACK_OUTPUT_LINES,
  STACK_WEB_URL_FILE,
  StackLifecycle,
  startInterrupted,
} from "./local-stack.js";
import type {
  ContainerRuntime,
  Fetch,
  RuntimeDeps,
  ServerBundle,
  ServerManifest,
} from "./mac-runtime.js";
import {
  CONTAINER_RUNTIME_VERSION,
  DownloadError,
  fetchServerBundle,
  installServerBundle,
  isInside,
  pruneRuntimes,
  RuntimeTooOldError,
  resolveContainerRuntime,
} from "./mac-runtime.js";
import { choosePort, postgresAnswers } from "./native-ports.js";
import { managesSearch, SEARXNG_VM } from "./native-search.js";
import {
  KOKORO_VM,
  removePreviousTranscriber,
  SPEECH_MODELS_DIRECTORY,
  SPEECH_MODELS_READY,
  WHISPER_VM,
} from "./native-speech.js";
import { COMPOSE_ONLY, LOG_NAMES, launchEnv, WEB_ENV } from "./native-stack-env.js";
import type { ServiceSpec, SpawnProcess } from "./native-stack-processes.js";
import { defaultSleep, killAndWait, Service, spawnProcess } from "./native-stack-processes.js";
import type { HelperVm } from "./native-vm.js";
import { inspectPublished, prepareVm } from "./native-vm.js";
import type { ModelEngine } from "./ollama-engine.js";
import { engineProgress, managedEngineEnv, OLLAMA_DIRECTORY } from "./ollama-engine.js";
import { nativePhoneAccessMatches, resolveNativePhoneAccessEnv } from "./phone-access.js";
import { removeOldVmImages } from "./release-images.js";

/** Phases between `up-start` and a stop or failure, while the stack runs or restarts. */
const ACTIVE_PHASES = new Set<DesktopLocalStackPhase>(["starting", "waiting-healthy", "ready"]);
export const NATIVE_PORTS_FILE = ".native-ports";
/** The database VM, network, volume (former project name kept for stored data); computers are `lares-<uuid>`. */
export const DATABASE_CONTAINER = "lares-postgres";
/** The image and digest Compose runs, so both stacks run the same database. */
export const POSTGRES_IMAGE =
  "postgres:16@sha256:e17e86066e5ef83e0952a9347f5c792b7ece00972e2aa787a6986f471b3dd3d5";
const POSTGRES_PLATFORM = "linux/arm64";
/** The owner and database. Fixed, so the owner can never be the runtime login whatever the `.env` names. */
const NATIVE_OWNER = "lares";
const NATIVE_DATABASE = "lares";
/** Written once a Docker move has copied everything, so a cut-short move reruns. */
const DOCKER_IMPORTED = ".docker-imported";
const COMPUTER_IMAGE = "ghcr.io/lzugaz/lares/computer";
const POSTGRES_LISTENING = "listening on IPv4 address";
const POSTGRES_READY = "database system is ready to accept connections";
const HEALTH_POLL_INTERVAL_MS = 1_000;
const POSTGRES_READY_TIMEOUT_MS = 120_000;
/** The VM logs ready before its published port reliably carries connections, so the host asks too. */
const DATABASE_ANSWER_ATTEMPTS = 30;
const MIGRATE_TIMEOUT_MS = 10 * 60_000;
const CLI_TIMEOUT_MS = 60_000;
const IMAGE_PULL_TIMEOUT_MS = 60 * 60_000;

interface NativePorts {
  postgres?: number;
  kokoro?: number;
  whisper?: number;
  searxng?: number;
  laya?: number;
  api?: number;
  /** Which runtime holds the database's volume: our own copy, or one the person runs. */
  database?: "ours" | "theirs";
}

export interface NativeStackDeps extends StackAliasDeps {
  stackDir: string;
  resourceDir: string;
  localWebUrl: string;
  imageTag: string;
  serverBundle: ServerBundle;
  /** Runs the server's JavaScript: Electron's own binary as Node, or Node itself. */
  nodeBinary: string;
  env: NodeJS.ProcessEnv;
  uid: number;
  hostComputer?: { url: string; token: string };
  run: RunDocker;
  fetch: Fetch;
  exists: (file: string) => boolean;
  probe: (url: string, signal: AbortSignal, token: string) => Promise<string | null>;
  randomHex: (bytes: number) => string;
  onState?: (state: DesktopLocalStackState) => void;
  /** Set once the person agreed to move a Docker stack; reruns into a new database until it completes. */
  importFromDocker?: (target: DockerImportTarget) => Promise<void>;
  spawn?: SpawnProcess;
  /** Keeps the local model engine running while the stack does; absent where there is none. */
  engine?: ModelEngine;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  databaseAnswers?: (port: number, signal: AbortSignal) => Promise<void>;
  portFree?: (port: number) => Promise<boolean>;
  allocatePort?: () => Promise<number>;
  detectLanIp?: () => string | null;
  /** Bytes of memory this Mac has; decides whether it also runs the decision engine. */
  totalMemory?: () => number;
  healthTimeoutMs?: number;
  installers?: Partial<{
    server: (
      deps: RuntimeDeps,
      bundle: ServerBundle,
    ) => Promise<{ dir: string; manifest: ServerManifest }>;
    containerRuntime: (
      deps: RuntimeDeps & {
        uid: number;
        exists: (file: string) => boolean;
        appRoot: string;
        logRoot: string;
        keepOurs?: boolean;
      },
    ) => Promise<ContainerRuntime>;
  }>;
}

class StartFailure extends Error {
  constructor(
    readonly userMessage: string,
    readonly output: string[] = [],
  ) {
    super(userMessage);
  }
}

const downloadFailed = () =>
  t("Downloading Lares failed. Check the internet connection, then retry.");
const servicesFailed = () => t("Lares services did not start. Check the output below, then retry.");

export class NativeStackController extends StackLifecycle {
  private background: AbortController | null = null;
  /** The voice server's image fetch and start, which run after the stack is ready. */
  private helpers: AbortController[] = [];
  private services: Service[] = [];
  private reclaimed = false;
  private quitStop: Promise<void> | "done" | null = null;
  /** The app version a downloaded update installs, whose server bundle is fetched ahead. */
  private nextVersion: string | null = null;
  private prefetch: { done: Promise<void>; abort: AbortController } | null = null;
  private pruning: Promise<void> = Promise.resolve();
  private appliedPhoneAccess: string | null = null;

  constructor(private readonly deps: NativeStackDeps) {
    super(deps.imageTag, deps.localWebUrl, deps.onState, deps);
  }

  /** True while any server process of this app is running, so quitting must stop them first. */
  hasProcesses(): boolean {
    return this.services.some((service) => service.alive) || (this.deps.engine?.alive() ?? false);
  }

  /** Processes stop with the app, so only ones this session still runs need the off-switch.
   * From `up-start` until a stop or failure, the stack is up or coming back: Postgres may
   * start before the next phase change, and a crashed service waits out its restart delay
   * with no phase change at all. */
  managedStackRunning(): boolean {
    return this.reclaimed || this.hasProcesses() || ACTIVE_PHASES.has(this.current.phase);
  }

  stopBeforeQuit(): Promise<void> | null {
    if (this.quitStop === "done") return null;
    if (this.quitStop !== null) return this.quitStop;
    if (!this.reclaimed && !this.hasProcesses()) return null;
    // Let the app finish quitting after this stop attempt.
    this.quitStop = bestEffort("stop native stack before quitting", this.stop()).then(() => {
      this.quitStop = "done";
    });
    return this.quitStop;
  }

  protected recordAliasOwnership() {
    // A stack from this session is already stopped through its service handles.
    if (this.services.length === 0) this.reclaimed = true;
  }

  /** Only processes this app started count: an orphan from a crashed launch is replaced. */
  async matchesDesiredStack(): Promise<boolean> {
    const live = () =>
      !this.stopInFlight() &&
      this.current.phase === "ready" &&
      this.services.every((service) => service.alive);
    if (!live()) return false;
    const token = await readStackToken(this.deps.stackDir);
    if (token === null || !(await nativePhoneAccessMatches(this.deps, this.appliedPhoneAccess)))
      return false;
    try {
      const probed = await this.deps.probe(this.currentWebUrl, AbortSignal.timeout(2_000), token);
      // A stop that began during the probe will end the server it answered from.
      return probed === this.deps.imageTag && live();
    } catch {
      return false;
    }
  }

  /** Fetches the next app update's server bundle ahead while this stack is up. */
  prefetchServerBundle(version: string) {
    if (version === this.deps.serverBundle.version || version === this.nextVersion) return;
    this.nextVersion = version;
    if (this.current.phase === "ready") this.startPrefetch();
  }

  private startPrefetch() {
    const version = this.nextVersion;
    if (version === null || this.prefetch !== null) return;
    const abort = new AbortController();
    const deps: RuntimeDeps = {
      dir: this.dir("runtime"),
      run: this.deps.run,
      fetch: this.deps.fetch,
      env: this.baseEnv(),
      signal: abort.signal,
      onBytes: () => undefined,
      onLine: () => undefined,
    };
    const install = this.deps.installers?.server ?? installServerBundle;
    const work = this.pruning.then(async () => {
      const bundle = await fetchServerBundle(deps, this.deps.serverBundle, version);
      if (bundle !== null) await install(deps, bundle);
    });
    const done = bestEffort("download the next server bundle", work).then(() => {
      if (this.prefetch?.done !== done) return;
      this.prefetch = null;
      // A newer update, or a restart that cut this one short, fetches again while the stack runs.
      if (abort.signal.aborted || this.nextVersion !== version) {
        if (this.current.phase === "ready") this.startPrefetch();
      }
    });
    this.prefetch = { done, abort };
  }

  /** Stops every process; the database, data and downloads stay for the next start. */
  protected async shutdown() {
    await this.stopServices();
    await this.deps.engine?.stop();
    if (this.reclaimed) {
      await this.stopOrphans(new AbortController().signal);
      this.reclaimed = false;
    }
    this.prefetch?.abort.abort();
    this.appliedPhoneAccess = null;
    this.setState(initialStackState(this.deps.imageTag));
  }

  protected async attemptFailed(error: unknown, signal: AbortSignal) {
    await this.stopServices();
    if (signal.aborted) {
      this.push({ type: "failed", message: startInterrupted() });
    } else if (error instanceof StartFailure) {
      this.push({ type: "failed", message: error.userMessage, output: error.output });
    } else {
      this.push({
        type: "failed",
        message: servicesFailed(),
        output: [error instanceof Error ? error.message : String(error)],
      });
    }
  }

  private dir(...parts: string[]) {
    return path.join(this.deps.stackDir, ...parts);
  }

  protected async attempt(signal: AbortSignal) {
    this.push({ type: "check-start" });
    await this.stopServices();
    for (const sub of ["runtime", "logs", "run", "data"]) {
      await mkdir(this.dir(sub), { recursive: true, mode: 0o700 });
    }
    this.push({ type: "prepare" });
    const template = await readFile(path.join(this.deps.resourceDir, STACK_ENV_TEMPLATE), "utf8");
    await ensureStackEnv(this.deps.stackDir, template, this.deps.randomHex);
    const stackToken = await ensureStackToken(this.deps.stackDir, this.deps.randomHex);
    const stackEnv = parseStackEnv(await readFile(this.dir(STACK_ENV_FILE), "utf8"));
    await this.stopOrphans(signal);
    this.reclaimed = false;
    await this.rotateLogs();

    this.push({ type: "pull-start" });
    // One failed install cancels the others, so a retry never races them over the same files.
    const installing = new AbortController();
    const runtimeDeps: RuntimeDeps = {
      dir: this.dir("runtime"),
      run: this.deps.run,
      fetch: this.deps.fetch,
      env: this.baseEnv(),
      signal: AbortSignal.any([signal, installing.signal]),
      onBytes: (name, bytes, total) => this.push({ type: "download", name, bytes, total }),
      onLine: (line) => this.push({ type: "output", line }),
    };
    await this.deps.engine?.ensure(engineProgress(signal, (event) => this.push(event)));
    const installers = this.deps.installers ?? {};
    const ports = await this.ports();
    let server: { dir: string; manifest: ServerManifest };
    let runtime: ContainerRuntime;
    const installs = [
      (installers.server ?? installServerBundle)(runtimeDeps, this.deps.serverBundle),
      (installers.containerRuntime ?? resolveContainerRuntime)({
        ...runtimeDeps,
        uid: this.deps.uid,
        exists: this.deps.exists,
        appRoot: this.dir("vm"),
        logRoot: this.dir("vm-logs"),
        keepOurs: ports.database === "ours",
      }).then(async (resolved) => {
        await this.pullDatabaseImage(resolved.cli, runtimeDeps.signal);
        return resolved;
      }),
    ] as const;
    try {
      [server, runtime] = await Promise.all(installs);
    } catch (error) {
      installing.abort();
      await Promise.allSettled(installs);
      if (signal.aborted) throw error;
      const detail = error instanceof Error ? error.message : String(error);
      if (error instanceof DownloadError) throw new StartFailure(downloadFailed(), [detail]);
      if (error instanceof RuntimeTooOldError)
        throw new StartFailure(
          t("The computer runtime already running is too old. Update or quit it, then retry."),
          [detail],
        );
      throw new StartFailure(servicesFailed(), [detail]);
    }

    this.push({ type: "up-start" });
    const user = NATIVE_OWNER;
    const database = NATIVE_DATABASE;
    const password = stackEnv.get("POSTGRES_PASSWORD") ?? "";
    const appPassword = stackEnv.get("POSTGRES_APP_PASSWORD") ?? "";
    const imported = this.dir(DOCKER_IMPORTED);
    const moving = this.deps.importFromDocker !== undefined && !this.deps.exists(imported);
    if (moving) {
      // Without the marker, files copied by a move that was cut short are copied again.
      await rm(this.dir("data"), { recursive: true, force: true });
      await mkdir(this.dir("data"), { recursive: true, mode: 0o700 });
    }
    const portFree = this.deps.portFree ?? portFreeOnLoopback;
    const allocate = this.deps.allocatePort ?? allocateLoopbackPort;
    const databasePort = await this.ensureDatabase(
      runtime,
      ports,
      password,
      portFree,
      allocate,
      signal,
    );
    const postgres = this.service({
      name: "postgres",
      command: runtime.cli,
      args: ["start", "--attach", DATABASE_CONTAINER],
      cwd: this.deps.stackDir,
      env: this.baseEnv(),
      stopSignal: "SIGINT",
    });
    postgres.start();
    // On first start the image initializes the database on a socket-only server, which reports
    // ready too; the real server is the one that then listens on the network.
    let listening = false;
    await postgres
      .waitForLine(
        (line) => {
          listening ||= line.includes(POSTGRES_LISTENING);
          return listening && line.includes(POSTGRES_READY);
        },
        POSTGRES_READY_TIMEOUT_MS,
        signal,
      )
      .catch((error: Error) => {
        throw new StartFailure(servicesFailed(), [...postgres.tail, error.message]);
      });
    await this.waitForDatabasePort(databasePort, signal);

    const at = (login: string, secret: string) =>
      `postgres://${encodeURIComponent(login)}:${encodeURIComponent(secret)}@127.0.0.1:${databasePort}/${encodeURIComponent(database)}`;
    if (moving && this.deps.importFromDocker) {
      try {
        // A retry restores into an empty database again; the Docker stack is untouched.
        await this.psql(
          runtime.cli,
          "postgres",
          `DROP DATABASE IF EXISTS ${database} WITH (FORCE);\nCREATE DATABASE ${database};\n`,
          signal,
        );
        await this.deps.importFromDocker({
          cli: runtime.cli,
          container: DATABASE_CONTAINER,
          env: this.baseEnv(),
          user,
          database,
          dataDir: this.dir("data"),
          signal,
          onLine: (line) => this.push({ type: "output", line }),
        });
        await writeFile(imported, "", { mode: 0o600 });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new StartFailure(
          t("Could not move your data from Docker. Check the output below, then retry."),
          [error instanceof Error ? error.message : String(error)],
        );
      }
    }

    const databaseUrl = at("lares_app", appPassword);
    const migrated = await this.deps.run(
      this.deps.nodeBinary,
      [path.join(server.dir, server.manifest.entrypoints.migrate)],
      {
        cwd: server.dir,
        env: {
          ...this.nodeEnv(),
          DATABASE_URL: databaseUrl,
          DATABASE_MIGRATION_URL: at(user, password),
          LARES_DB_PACKAGE_DIR: path.join(server.dir, "packages", "db"),
        },
        timeoutMs: MIGRATE_TIMEOUT_MS,
        signal,
        onLine: (line) => this.push({ type: "output", line }),
      },
    );
    if (migrated.code !== 0) throw new StartFailure(servicesFailed());

    ports.api = await choosePort(ports.api, portFree, allocate, [databasePort]);
    // Unless `.env` points voice at a server of its own, the stack runs Kokoro for it.
    const managesSpeech = !stackEnv.get("LARES_LOCAL_SPEECH_URL");
    // The same for transcription: Whisper, unless `.env` names a server of its own.
    const managesTranscription = !stackEnv.get("LARES_LOCAL_TRANSCRIPTION_URL");
    if (managesSpeech)
      ports.kokoro = await choosePort(ports.kokoro, portFree, allocate, [databasePort, ports.api]);
    // compat-shim(after v0.23.0): the previous transcriber, while the models are not here.
    const previous =
      managesTranscription &&
      (await this.inspectPublished(
        runtime.cli,
        WHISPER_VM.container,
        WHISPER_VM.containerPort,
        signal,
      ));
    const modelsReady = existsSync(this.dir(SPEECH_MODELS_DIRECTORY, SPEECH_MODELS_READY));
    if (previous && !modelsReady)
      ports.whisper = await choosePort(ports.whisper, portFree, allocate, [
        databasePort,
        ports.api,
        ports.kokoro ?? 0,
      ]);
    const detectedDecision = await detectedDecisionEnv(this.deps.fetch, stackEnv);
    const memory = (this.deps.totalMemory ?? totalmem)();
    const managesDecision = managesDecisionEngine(stackEnv, detectedDecision, memory);
    const taken = [databasePort, ports.api, ports.kokoro ?? 0, ports.whisper ?? 0];
    const managesWeb = managesSearch(stackEnv);
    if (managesWeb) {
      ports.searxng = await choosePort(ports.searxng, portFree, allocate, taken);
      taken.push(ports.searxng);
    }
    if (managesDecision) ports.laya = await choosePort(ports.laya, portFree, allocate, taken);
    await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
    const webPort = Number(new URL(this.currentWebUrl).port);
    const chosenWeb = await choosePort(webPort, portFree, allocate, [databasePort, ports.api]);
    if (chosenWeb !== webPort) this.currentWebUrl = `http://127.0.0.1:${chosenWeb}`;
    await writePrivateFile(this.dir(STACK_WEB_URL_FILE), this.currentWebUrl);

    const phoneNet = await resolveNativePhoneAccessEnv(this.deps, this.currentWebUrl, stackEnv);
    const computerImage = `${stackEnv.get("LARES_COMPUTER_IMAGE") || COMPUTER_IMAGE}:${this.deps.imageTag}`;
    const appEnv = this.appEnv(stackEnv, {
      DATABASE_URL: databaseUrl,
      LOCAL_VM_CLI: runtime.cli,
      LOCAL_VM_COMPUTER_IMAGE: computerImage,
      LARES_DESKTOP_STACK_TOKEN: stackToken,
      // The server runs on this computer, so folders chosen in the app are the ones it reads.
      LARES_KNOWLEDGE_FOLDERS: "on",
      ...phoneNet.apiEnv,
      ...managedEngineEnv(this.deps.engine, stackEnv),
      ...(managesSpeech ? { LARES_LOCAL_SPEECH_URL: `http://127.0.0.1:${ports.kokoro}/v1` } : {}),
      ...(managesTranscription
        ? { LARES_SPEECH_MODELS_DIR: this.dir(SPEECH_MODELS_DIRECTORY) }
        : {}),
      ...(previous && !modelsReady
        ? { LARES_PREVIOUS_TRANSCRIPTION_URL: `http://127.0.0.1:${ports.whisper}/v1` }
        : {}),
      ...(managesWeb ? { WEB_SEARCH_URL: `http://127.0.0.1:${ports.searxng}/search` } : {}),
      ...detectedDecision,
      ...(managesDecision ? { LARES_DECISION_URL: `http://127.0.0.1:${ports.laya}` } : {}),
    });
    const entry = (name: keyof ServerManifest["entrypoints"]) =>
      path.join(server.dir, server.manifest.entrypoints[name]);
    const node = (name: string, args: string[], env: Record<string, string>) =>
      this.service({
        name,
        command: this.deps.nodeBinary,
        args,
        cwd: server.dir,
        env,
        stopSignal: "SIGTERM",
      });
    const api = node("api", [entry("api")], {
      ...appEnv,
      API_HOST: "127.0.0.1",
      API_PORT: String(ports.api),
      AUTH_PASSWORD_ENABLED: stackEnv.get("AUTH_PASSWORD_ENABLED") || "true",
      AUTH_BREACHED_PASSWORD_CHECK_ENABLED:
        stackEnv.get("AUTH_BREACHED_PASSWORD_CHECK_ENABLED") || "false",
    });
    // Busy runs allocate fast; a larger young generation cuts the worker's garbage collection.
    const worker = node("worker", ["--max-semi-space-size=64", entry("worker")], appEnv);
    const web = node("web", [entry("web")], {
      ...this.nodeEnv(),
      ...Object.fromEntries(
        WEB_ENV.flatMap((name) => {
          const value = stackEnv.get(name);
          return value ? [[name, value]] : [];
        }),
      ),
      API_PROXY_TARGET: `http://127.0.0.1:${ports.api}`,
      SCREEN_PROXY_SECRET: stackEnv.get("SCREEN_PROXY_SECRET") ?? "",
      ...phoneNet.webEnv,
      WEB_PORT: String(chosenWeb),
      LARES_DESKTOP_STACK_TOKEN: stackToken,
      LARES_IMAGE_TAG: this.deps.imageTag,
    });
    for (const service of [api, worker, web]) service.start();

    this.push({ type: "wait-start" });
    const sleep = this.deps.sleep ?? defaultSleep;
    const deadline = Date.now() + (this.deps.healthTimeoutMs ?? STACK_HEALTH_TIMEOUT_MS);
    const crashed = () => this.services.find((service) => !service.alive);
    let apiHealthy = false;
    const runtimeRoot = await this.runtimeRoot(runtime.cli);
    while (!signal.aborted) {
      const down = crashed();
      if (down)
        throw new StartFailure(servicesFailed(), [...down.tail, `${down.spec.name} exited`]);
      apiHealthy ||= await this.deps
        .fetch(`http://127.0.0.1:${ports.api}/health`, { signal })
        .then((response) => response.ok)
        .catch(() => false);
      if (
        apiHealthy &&
        (await this.deps.probe(this.currentWebUrl, signal, stackToken)) === this.deps.imageTag
      ) {
        // A service that exits while the probe resolves is not restarted, so fail, not report ready.
        const down = crashed();
        if (down)
          throw new StartFailure(servicesFailed(), [...down.tail, `${down.spec.name} exited`]);
        this.appliedPhoneAccess = phoneNet.identity;
        this.push({ type: "ready" });
        // A prefetch in flight keeps its partial files; the next start prunes instead.
        if (this.prefetch === null) {
          this.pruning = pruneRuntimes(this.dir("runtime"), [
            `container-${CONTAINER_RUNTIME_VERSION}`,
            OLLAMA_DIRECTORY,
            path.basename(path.dirname(server.dir)),
            ...(this.nextVersion === null ? [] : [`server-${this.nextVersion}`]),
            ...runtimeRoot,
          ]).catch(() => undefined);
          await this.pruning;
        }
        void bestEffort("remove old release images", this.removeOldImages(runtime.cli));
        this.startPrefetch();
        this.pullComputerImage(runtime.cli, computerImage);
        if (managesSpeech && ports.kokoro !== undefined)
          this.startVm(KOKORO_VM, runtime.cli, ports.kokoro);
        if (previous && !modelsReady && ports.whisper !== undefined)
          this.startVm(WHISPER_VM, runtime.cli, ports.whisper);
        if (previous && modelsReady)
          await removePreviousTranscriber((args) =>
            this.deps.run(runtime.cli, args, {
              cwd: this.deps.stackDir,
              env: this.baseEnv(),
              signal,
              timeoutMs: CLI_TIMEOUT_MS,
            }),
          );
        if (managesWeb && ports.searxng !== undefined)
          this.startVm(SEARXNG_VM, runtime.cli, ports.searxng);
        if (managesDecision && ports.laya !== undefined)
          this.startVm(layaVm(this.deps.imageTag), runtime.cli, ports.laya);
        return;
      }
      if (Date.now() >= deadline) break;
      await sleep(HEALTH_POLL_INTERVAL_MS, signal);
    }
    if (signal.aborted) throw new Error("aborted");
    throw new StartFailure(
      t("The stack started but the web app did not answer. Retry, and check the output below."),
      [...api.tail, ...web.tail].slice(-STACK_OUTPUT_LINES),
    );
  }

  private removeOldImages(cli: string) {
    const options = { cwd: this.deps.stackDir, env: this.baseEnv(), timeoutMs: CLI_TIMEOUT_MS };
    return removeOldVmImages({
      tag: this.deps.imageTag,
      dir: this.deps.stackDir,
      cli: (args) => this.deps.run(cli, args, options),
    });
  }

  /** Our own runtime copy may be an older pinned version still running; keep its directory. */
  private async runtimeRoot(cli: string): Promise<string[]> {
    const root = path.dirname(path.dirname(cli));
    return (await isInside(this.dir("runtime"), root)) ? [path.basename(root)] : [];
  }

  /**
   * Leaves the database VM created and stopped, publishing the saved port while it is free. A VM
   * left running by a launch that crashed is stopped first, since the runtime only attaches to a
   * VM it starts. A taken port recreates the VM on a new one; the volume, and so the data, stays.
   * Which runtime holds the database is recorded before anything is created in it, so a launch cut
   * short part-way still points later launches at that runtime.
   */
  private async ensureDatabase(
    runtime: ContainerRuntime,
    ports: NativePorts,
    password: string,
    portFree: (port: number) => Promise<boolean>,
    allocate: () => Promise<number>,
    signal: AbortSignal,
  ) {
    const cli = runtime.cli;
    const holder = runtime.ours ? "ours" : "theirs";
    let existing = await this.inspectDatabase(cli, signal);
    if (existing === null && ports.database !== undefined && ports.database !== holder) {
      throw new StartFailure(
        t("Your Lares data is in a different computer runtime. Quit the one running, then retry."),
      );
    }
    if (ports.database === undefined) {
      ports.database = holder;
      await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
    }
    if (existing?.running)
      await this.runtimeCommand(cli, ["stop", "--time", "30", DATABASE_CONTAINER], signal);
    const port = await choosePort(existing?.port ?? ports.postgres, portFree, allocate);
    ports.postgres = port;
    if (existing && existing.port !== port) {
      await this.runtimeCommand(cli, ["rm", DATABASE_CONTAINER], signal);
      existing = null;
    }
    if (existing === null) {
      for (const kind of ["network", "volume"]) {
        await this.runtimeCommand(cli, [kind, "create", DATABASE_CONTAINER], signal, {
          exists: true,
        });
      }
      await this.runtimeCommand(
        cli,
        [
          "create",
          "--name",
          DATABASE_CONTAINER,
          "--platform",
          POSTGRES_PLATFORM,
          "--network",
          DATABASE_CONTAINER,
          "--volume",
          `${DATABASE_CONTAINER}:/var/lib/postgresql/data`,
          // The volume's root holds lost+found, which initdb refuses.
          "--env",
          "PGDATA=/var/lib/postgresql/data/pgdata",
          "--env",
          `POSTGRES_USER=${NATIVE_OWNER}`,
          "--env",
          `POSTGRES_DB=${NATIVE_DATABASE}`,
          // Named only, so the value comes from the CLI's environment instead of its arguments.
          "--env",
          "POSTGRES_PASSWORD",
          "--publish",
          `127.0.0.1:${port}:5432`,
          "--memory",
          "1g",
          POSTGRES_IMAGE,
        ],
        signal,
        { env: { POSTGRES_PASSWORD: password } },
      );
    }
    await writePrivateFile(this.dir(NATIVE_PORTS_FILE), JSON.stringify(ports));
    return port;
  }

  private inspectDatabase(cli: string, signal: AbortSignal) {
    return this.inspectPublished(cli, DATABASE_CONTAINER, 5432, signal);
  }

  private inspectPublished(
    cli: string,
    container: string,
    containerPort: number,
    signal: AbortSignal,
  ) {
    return inspectPublished(this.deps.run, cli, container, containerPort, {
      cwd: this.deps.stackDir,
      env: this.baseEnv(),
      timeoutMs: CLI_TIMEOUT_MS,
      signal,
    });
  }

  /** Starts a helper VM once the stack is ready, so a first launch never waits on its image. */
  private startVm(vm: HelperVm, cli: string, port: number) {
    const controller = new AbortController();
    this.helpers.push(controller);
    const { signal } = controller;
    const options = { cwd: this.deps.stackDir, env: this.baseEnv(), signal };
    const output = (line: string) => this.push({ type: "output", line });
    prepareVm(vm, {
      port,
      signal,
      output,
      probe: (args, timeoutMs, onLine) =>
        this.deps.run(cli, args, { ...options, timeoutMs, onLine }),
      inspect: () => this.inspectPublished(cli, vm.container, vm.containerPort, signal),
      command: (args) => this.runtimeCommand(cli, args, signal),
    })
      .then(() =>
        this.service({
          name: vm.name,
          command: cli,
          args: ["start", "--attach", vm.container],
          cwd: this.deps.stackDir,
          env: this.baseEnv(),
          stopSignal: "SIGINT",
        }).start(),
      )
      .catch((error: unknown) => {
        if (!signal.aborted && vm.failure !== null)
          output(`${vm.failure}: ${error instanceof Error ? error.message : String(error)}`);
      });
  }

  /** Fetches only the image's Apple silicon variant; one already present is not fetched again. */
  private async pullDatabaseImage(cli: string, signal: AbortSignal) {
    const options = { cwd: this.deps.stackDir, env: this.baseEnv(), signal };
    const present = await this.deps.run(cli, ["image", "inspect", POSTGRES_IMAGE], {
      ...options,
      timeoutMs: CLI_TIMEOUT_MS,
    });
    if (present.code === 0) return;
    const pulled = await this.deps.run(
      cli,
      ["image", "pull", "--platform", POSTGRES_PLATFORM, "--progress", "plain", POSTGRES_IMAGE],
      {
        ...options,
        timeoutMs: IMAGE_PULL_TIMEOUT_MS,
        onLine: (line) => this.push({ type: "output", line }),
      },
    );
    if (pulled.code !== 0 && !signal.aborted)
      throw new DownloadError(`Pulling the database image exited with code ${pulled.code}`);
  }

  private async waitForDatabasePort(port: number, signal: AbortSignal) {
    const answers = this.deps.databaseAnswers ?? postgresAnswers;
    const sleep = this.deps.sleep ?? defaultSleep;
    for (let attempt = 1; ; attempt++) {
      try {
        return await answers(port, signal);
      } catch (error) {
        if (signal.aborted) throw error;
        if (attempt === DATABASE_ANSWER_ATTEMPTS)
          throw new StartFailure(servicesFailed(), [
            `Postgres did not answer on 127.0.0.1:${port}: ${error instanceof Error ? error.message : String(error)}`,
          ]);
        await sleep(HEALTH_POLL_INTERVAL_MS, signal);
      }
    }
  }

  private async runtimeCommand(
    cli: string,
    args: string[],
    signal: AbortSignal,
    options: { env?: Record<string, string>; exists?: boolean } = {},
  ) {
    const result = await this.deps.run(cli, args, {
      cwd: this.deps.stackDir,
      env: { ...this.baseEnv(), ...options.env },
      timeoutMs: CLI_TIMEOUT_MS,
      signal,
    });
    if (result.code === 0 || (options.exists && /already exists/i.test(result.stderr))) return;
    throw new StartFailure(servicesFailed(), [
      ...result.stderr.trim().split("\n").slice(-3),
      `container ${args.slice(0, 2).join(" ")} exited with code ${result.code}`,
    ]);
  }

  /** Runs SQL as the owner over the VM's own socket, so no password is needed or passed. */
  private async psql(cli: string, database: string, sql: string, signal: AbortSignal) {
    const result = await this.deps.run(
      cli,
      [
        "exec",
        "--interactive",
        DATABASE_CONTAINER,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-q",
        "-U",
        NATIVE_OWNER,
        "-d",
        database,
      ],
      {
        cwd: this.deps.stackDir,
        env: this.baseEnv(),
        timeoutMs: CLI_TIMEOUT_MS,
        signal,
        input: sql,
      },
    );
    if (result.code !== 0)
      throw new Error(`psql exited with code ${result.code}: ${result.stderr.trim()}`);
  }

  private async ports(): Promise<NativePorts> {
    const raw = await readPrivateFile(this.dir(NATIVE_PORTS_FILE), 256);
    try {
      const parsed = JSON.parse(raw ?? "{}") as NativePorts;
      return {
        postgres: Number.isInteger(parsed.postgres) ? parsed.postgres : undefined,
        api: Number.isInteger(parsed.api) ? parsed.api : undefined,
        database:
          parsed.database === "ours" || parsed.database === "theirs" ? parsed.database : undefined,
      };
    } catch {
      return {};
    }
  }

  private service(spec: ServiceSpec): Service {
    const service = new Service(spec, {
      spawn: this.deps.spawn ?? spawnProcess,
      logDir: this.dir("logs"),
      runDir: this.dir("run"),
      // Before the stack is ready a crash fails the start instead.
      onCrash: () => this.current.phase === "ready",
    });
    this.services.push(service);
    return service;
  }

  private async stopServices() {
    this.background?.abort();
    this.background = null;
    for (const helper of this.helpers) helper.abort();
    this.helpers = [];
    const services = this.services;
    this.services = [];
    const database = services.filter((service) => service.spec.name === "postgres");
    await Promise.all(
      services.filter((service) => !database.includes(service)).map((service) => service.stop()),
    );
    await Promise.all(database.map((service) => service.stop(30_000)));
  }

  /** A launch that crashed can leave its processes running; stop any whose command is ours. */
  private async stopOrphans(signal: AbortSignal) {
    const files = await readdir(this.dir("run")).catch(() => [] as string[]);
    // As in a normal stop, the database goes last: a worker that loses it first stops slowly.
    files.sort((a, b) => Number(a === "postgres.pid") - Number(b === "postgres.pid"));
    for (const file of files) {
      if (!file.endsWith(".pid")) continue;
      const pidFile = this.dir("run", file);
      const pid = Number.parseInt((await readPrivateFile(pidFile, 32)) ?? "", 10);
      if (Number.isInteger(pid) && pid > 1) {
        const command = await this.deps.run(
          "/bin/ps",
          ["-ww", "-o", "command=", "-p", String(pid)],
          {
            cwd: this.deps.stackDir,
            env: this.baseEnv(),
            timeoutMs: 5_000,
            signal,
          },
        );
        if (command.code === 0 && command.stdout.includes(this.deps.stackDir + path.sep)) {
          const stopSignal = file === "postgres.pid" ? "SIGINT" : "SIGTERM";
          await killAndWait(pid, stopSignal, signal, this.deps.sleep);
        }
      }
      await rm(pidFile, { force: true });
    }
  }

  private async rotateLogs() {
    for (const name of LOG_NAMES) {
      await rename(this.dir("logs", `${name}.log`), this.dir("logs", `${name}.previous.log`)).catch(
        () => undefined,
      );
    }
  }

  /** Background download so the first computer starts quickly; the stack does not wait for it. */
  private pullComputerImage(cli: string, image: string) {
    const controller = new AbortController();
    this.background = controller;
    void this.deps
      .run(cli, ["image", "pull", "--progress", "plain", image], {
        cwd: this.deps.stackDir,
        env: this.baseEnv(),
        timeoutMs: IMAGE_PULL_TIMEOUT_MS,
        signal: controller.signal,
      })
      .catch(() => undefined);
  }

  private baseEnv(): Record<string, string> {
    return launchEnv(this.deps.env);
  }

  /** Electron's binary runs as Node, and the server reads no `.env` of its own. */
  private nodeEnv(): Record<string, string> {
    return {
      ...this.baseEnv(),
      ELECTRON_RUN_AS_NODE: "1",
      LARES_ENV_FILE: "none",
      NODE_ENV: "production",
    };
  }

  /** The API and worker: the person's `.env` (as Compose passes it), then what this stack fixes. */
  private appEnv(
    stackEnv: Map<string, string>,
    fixed: Record<string, string>,
  ): Record<string, string> {
    const fromFile = Object.fromEntries(
      [...stackEnv].filter(([name, value]) => value !== "" && !COMPOSE_ONLY.test(name)),
    );
    const configuredPath = stackEnv.get("PATH");
    return {
      ...fromFile,
      ...this.nodeEnv(),
      ...(configuredPath === undefined ? {} : { PATH: configuredPath }),
      DATA_DIR: this.dir("data"),
      WAKEUP_DRIVER: "graphile",
      AGENT_RUNTIME: "pi",
      SANDBOX_PROVIDER: "local-vm",
      SANDBOX_HOST_URL: this.deps.hostComputer?.url ?? "",
      SANDBOX_HOST_TOKEN: this.deps.hostComputer?.token ?? "",
      // As on Docker: content stays on this computer, under its own disk encryption.
      CONTENT_ENCRYPTION: "off",
      // Only this computer can reach the stack, so its own model and tool servers are fair game.
      MCP_ALLOW_PRIVATE_ENDPOINT: "true",
      BETTER_AUTH_URL: this.currentWebUrl,
      WEB_ORIGIN: this.currentWebUrl,
      API_URL: this.currentWebUrl,
      ...fixed,
    };
  }
}

/** Once an app update is downloaded, a native stack fetches the server bundle it will run. */
export function prefetchForUpdate(stack: unknown, update: DesktopUpdateState) {
  if (update.phase !== "ready" || update.availableVersion === null) return;
  if (stack instanceof NativeStackController) stack.prefetchServerBundle(update.availableVersion);
}
