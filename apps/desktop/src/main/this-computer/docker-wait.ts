// What setup does while Docker's engine does not answer: opens Docker when it is closed, waits
// for one that is open, restarts a Docker Desktop that failed, and picks a start back up when the
// engine went away in the middle of it.

import { t } from "../i18n.js";
import type { RunDockerResult } from "./docker-cli.js";
import { classifyDockerFailure, LOCAL_DOCKER_CONTEXTS, usesLocalDaemon } from "./docker-cli.js";
import { FULL_DISK_BYTES } from "./docker-space.js";
import type { LocalStackDeps } from "./local-stack.js";
import type { LocalStackEvent } from "./stack-state.js";

/** After this long, a Docker app setup opened has likely quit or is waiting on the person. */
const DOCKER_APP_START_GRACE_MS = 90_000;
/**
 * How long an open Docker Desktop's engine stays unanswered before Lares acts. A healthy start on
 * a small computer takes minutes, so silence alone waits long; Docker's own report of its busy
 * data disk is proof enough after one.
 */
const DOCKER_DISK_BUSY_AFTER_MS = 60_000;
const DOCKER_OFFER_RESTART_AFTER_MS = 3 * 60_000;
const DOCKER_RESTART_ALONE_AFTER_MS = 10 * 60_000;
/** Docker may have failed a little before Lares first looked. */
const DOCKER_LOG_LEAD_MS = 5 * 60_000;
/** `runDocker`'s exit for a command that ran out of time. */
const TIMED_OUT = 124;
/** How often one start is picked back up after the engine went away under it. */
const RESUMES = 2;
/** What a command in flight reports when the engine is switched off under it. */
const CUT_OFF = /\bEOF\b|error reading from server|connection reset by peer/i;

interface DockerWaitIo {
  push: (event: LocalStackEvent) => void;
  docker: (binary: string, args: string[], signal: AbortSignal) => Promise<RunDockerResult>;
}

export class DockerWait {
  /** Set once setup has tried to start the Docker app, so a re-check never reopens it on top of the person's work. */
  private appLaunch: { app: string | null; at: number } | undefined;
  /** Since when the engine has not answered. */
  private silentSince: number | undefined;
  private restartRequested = false;
  private restarting = false;
  /** Lares restarts Docker by itself only while nothing has restarted it in this run of the app. */
  private restarted = false;
  /** Set while waiting for an engine that went away in the middle of a start. */
  private stopped = false;
  private resumes = 0;

  constructor(
    private readonly deps: LocalStackDeps,
    /** Written once Docker has answered this app before. */
    private readonly composeFile: string,
    private readonly io: DockerWaitIo,
  ) {}

  private now() {
    return (this.deps.now ?? Date.now)();
  }

  /** The person's press; false when there is nothing to restart or a restart is on its way. */
  askForRestart(): boolean {
    if (!this.deps.dockerDesktop || this.restartRequested || this.restarting) return false;
    this.restartRequested = true;
    return true;
  }

  restartAsked(): boolean {
    return this.restartRequested;
  }

  /** False when the restart was asked for and did not get Docker back, so the start ends. */
  async restartIfAsked(binary: string, signal: AbortSignal): Promise<boolean> {
    if (!this.restartRequested) return true;
    this.restartRequested = false;
    return this.restart(binary, signal, false);
  }

  answered() {
    // A Docker quit later may be opened again.
    this.appLaunch = undefined;
    this.silentSince = undefined;
    this.stopped = false;
  }

  ready() {
    this.resumes = 0;
  }

  /**
   * A pull or `up` failed. "waiting" when the engine went away under it and the start is picked up
   * once it answers (Docker keeps finished layers); "gave-up" once that happened too often.
   */
  async lost(
    binary: string,
    failed: RunDockerResult,
    signal: AbortSignal,
  ): Promise<"waiting" | "gave-up" | "disk-full" | "other"> {
    const info = await this.io.docker(binary, ["info", "--format", "{{.ServerVersion}}"], signal);
    const output = `${failed.stdout}\n${failed.stderr}`;
    const answers = info.code === 0 && info.stdout.trim() !== "";
    // A full disk is the cause, whatever Docker said as it fell over.
    if (classifyDockerFailure(output) === "disk-full" || (!answers && (await this.diskFull()))) {
      this.resumes = 0;
      return "disk-full";
    }
    const gone =
      !answers || CUT_OFF.test(output) || classifyDockerFailure(output) === "daemon-down";
    if (!gone || signal.aborted || this.resumes >= RESUMES) {
      this.resumes = 0;
      return gone ? "gave-up" : "other";
    }
    this.resumes += 1;
    this.stopped = true;
    if (!answers) await this.unanswered(binary, info.code, signal);
    else this.io.push({ type: "docker-not-running", message: stoppedMessage() });
    return "waiting";
  }

  /** The engine does not answer: opens Docker once when it is closed, and says what to do. */
  async unanswered(binary: string, code: number, signal: AbortSignal) {
    this.silentSince ??= this.now();
    // A daemon chosen by DOCKER_HOST or another context is not the app behind this CLI.
    const local = usesLocalDaemon(this.deps.env);
    const desktop = local ? this.deps.dockerDesktop : undefined;
    const running = (await desktop?.running()) ?? false;
    const full = local && (await this.diskFull());
    // Opening a Docker Desktop that is starting or closing could disturb it, so it is waited for.
    if (this.appLaunch === undefined && !running && !full) {
      const app = local ? ((await this.deps.launchDockerApp?.(binary)) ?? null) : null;
      this.appLaunch = { app, at: this.now() };
    }
    if (full) {
      this.io.push({
        type: "docker-not-running",
        message: t(
          "The disk is full, so Docker cannot run. Free up space on this drive. If Docker stays stuck, press Restart Docker, which also closes other open Linux (WSL) windows.",
        ),
        ...(desktop ? { dockerDesktop: "stuck" as const } : {}),
      });
      return;
    }
    // A Docker that never got as far as this stack is a first setup, waiting on the person.
    const ranBefore = running && this.deps.exists(this.composeFile);
    const silent = this.now() - this.silentSince;
    if (ranBefore) {
      const diskBusy =
        silent >= DOCKER_DISK_BUSY_AFTER_MS &&
        (await desktop!.diskBusySince(this.silentSince - DOCKER_LOG_LEAD_MS));
      // A command that timed out may be a Docker that is only busy, so it never counts alone.
      const failed = diskBusy || (silent >= DOCKER_RESTART_ALONE_AFTER_MS && code !== TIMED_OUT);
      if (failed && !this.restarted && (await this.mayRestartAlone(binary, signal))) {
        if (await this.restart(binary, signal, true))
          this.io.push({
            type: "docker-not-running",
            message: t("Starting {app}…", { app: "Docker Desktop" }),
            dockerDesktop: "starting",
          });
        return;
      }
      if (diskBusy || silent >= DOCKER_OFFER_RESTART_AFTER_MS) {
        this.io.push({
          type: "docker-not-running",
          message: stuckMessage(),
          dockerDesktop: "stuck",
        });
        return;
      }
    }
    const app = this.appLaunch ? this.appLaunch.app : "Docker Desktop";
    const since = this.appLaunch?.at ?? this.silentSince;
    const starting = app !== null && (ranBefore || this.now() - since < DOCKER_APP_START_GRACE_MS);
    // A missing WSL is the one cause setup can name, so it is named before the general help.
    const wslMissing =
      !starting && this.deps.platform === "win32" && (await this.deps.wslReady?.()) === false;
    this.io.push({
      type: "docker-not-running",
      // An open Docker Desktop is never offered to be opened.
      ...(running ? { dockerDesktop: "starting" as const } : {}),
      message:
        this.stopped && (starting || silent < DOCKER_APP_START_GRACE_MS)
          ? stoppedMessage()
          : starting
            ? t("Starting {app}…", { app })
            : wslMissing
              ? t(
                  "Windows needs WSL, or a newer one, for Docker. Run wsl --install in PowerShell as administrator, then restart your computer.",
                )
              : notRunningMessage(this.deps.platform),
    });
  }

  private async diskFull() {
    const free = await this.deps.dockerDesktop?.freeBytes();
    return free !== null && free !== undefined && free < FULL_DISK_BYTES;
  }

  /** Nobody else's WSL is open, and the Docker that does not answer is Docker Desktop's own. */
  private async mayRestartAlone(binary: string, signal: AbortSignal) {
    const context = await this.io.docker(binary, ["context", "show"], signal);
    return (
      context.code === 0 &&
      LOCAL_DOCKER_CONTEXTS.has(context.stdout.trim()) &&
      (await this.deps.dockerDesktop!.onlyDockerInWsl())
    );
  }

  /** True once Docker Desktop is coming back. */
  private async restart(binary: string, signal: AbortSignal, alone: boolean) {
    this.io.push({ type: "docker-restart", message: t("Restarting Docker…") });
    this.restarted = true;
    this.restarting = true;
    const result = await this.deps.dockerDesktop!.restart(binary, signal, { alone }).finally(() => {
      this.restarting = false;
    });
    this.silentSince = this.now();
    if (result === "restarted") {
      this.appLaunch = { app: "Docker Desktop", at: this.now() };
      return true;
    }
    // The next look starts afresh, and may open Docker again.
    this.appLaunch = undefined;
    if (result === "interrupted") {
      this.io.push({
        type: "failed",
        message: t("The start was interrupted. Retry to continue."),
      });
    } else if (result === "wsl-in-use") {
      this.io.push({ type: "docker-not-running", message: stuckMessage(), dockerDesktop: "stuck" });
    } else {
      this.io.push({
        type: "failed",
        message: restartFailureMessage(result),
        ...(result === "still-running" ? { dockerDesktop: "stuck" as const } : {}),
      });
    }
    return false;
  }
}

const stoppedMessage = () => t("Docker stopped. Lares is waiting for it, then carries on.");

const stuckMessage = () =>
  t("Docker is open but not answering. Restart Docker also closes other open Linux (WSL) windows.");

function restartFailureMessage(result: "still-running" | "wsl-stuck" | "not-started"): string {
  if (result === "still-running")
    return t(
      "Docker Desktop did not close. Quit it from its icon near the clock, then press Restart Docker.",
    );
  if (result === "wsl-stuck")
    return t("WSL did not shut down. Restart your computer, then open Lares again.");
  return t("Could not start Docker Desktop. Open it, then press Retry.");
}

/** Linux runs Docker Engine as a service, which is started rather than opened. */
function notRunningMessage(platform: string): string {
  if (platform === "linux")
    return t("Docker is installed but not running. Start the Docker service to continue.");
  // A fresh install on Windows usually waits on one of these.
  return platform === "win32"
    ? t(
        "Docker Desktop is not running yet. Open it and accept its terms. If it asks to update WSL, run wsl --update in PowerShell. If it asks you to restart, restart your computer.",
      )
    : t("Docker is installed but not running. Open it to continue.");
}
