import { mkdir, open, rm } from "node:fs/promises";
import path from "node:path";
import type { DesktopDockerSetupState } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import { t } from "../../i18n.js";
import { dockerDownloadUrl } from "../docker-cli.js";
import type { DockerHost } from "./windows.js";
import { INSTALLER_NAME } from "./windows.js";

/** Room for the installer, Docker Desktop and the Lares images. */
export const NEEDED_FREE_BYTES = 10e9;
/** A download that sends nothing for this long has lost its connection. */
const STALL_MS = 60_000;
/** Progress is pushed at most once per this many bytes. */
const PROGRESS_STEP_BYTES = 2 * 1024 * 1024;

type Problem =
  | "offline"
  | "disk"
  | "declined"
  | "virtualization"
  | "already-installing"
  | "untrusted"
  | "failed";

function problemMessage(problem: Problem): string {
  switch (problem) {
    case "offline":
      return t(
        "Could not download Docker Desktop. Check your internet connection, then try again.",
      );
    case "disk":
      return t("There is not enough free disk space. Free at least {size}, then try again.", {
        size: "10 GB",
      });
    case "declined":
      return t(
        "Windows did not give permission. Try again and choose Yes, or ask this computer’s administrator.",
      );
    case "virtualization":
      return t(
        "Virtualization is turned off. Turn it on in your computer’s BIOS or UEFI settings, then try again.",
      );
    case "already-installing":
      return t("Docker is already being installed. Lares carries on when it is done.");
    case "untrusted":
      return t(
        "The download was not signed by Docker, so Lares deleted it without running it. Download Docker Desktop yourself instead.",
      );
    case "failed":
      return t(
        "Docker’s installer did not finish. Try again, or download Docker Desktop and run it yourself.",
      );
  }
}

/**
 * Where WSL already works, Docker installs for this person alone and Windows asks nothing of an
 * administrator. Otherwise the installer has to add WSL, which needs the all-users install.
 */
export function installPlan(wslReady: boolean): { args: string; elevate: boolean } {
  return wslReady
    ? { args: "install --user --quiet", elevate: false }
    : { args: "install --quiet", elevate: true };
}

type InstallOutcome = "installed" | "restart" | "declined" | "untrusted" | "failed";

/** Windows' "a restart is required" and "a restart has begun". */
const RESTART_CODES = new Set([3010, 1641]);

/** Reads the lines of `INSTALLER_SCRIPT`; `wslReady` is asked again after the installer ran. */
export function installOutcome(output: string, wslReady: boolean): InstallOutcome {
  const lines = output.split(/\r?\n/).map((line) => line.trim());
  if (lines.includes("untrusted")) return "untrusted";
  if (lines.includes("declined")) return "declined";
  const exit = lines.map((line) => /^exit (-?\d+)$/.exec(line)?.[1]).find(Boolean);
  if (exit === undefined) return "failed";
  if (RESTART_CODES.has(Number(exit))) return "restart";
  if (Number(exit) !== 0) return "failed";
  return wslReady ? "installed" : "restart";
}

export interface DockerSetupDeps {
  /** False for the Store build, which promises to download no other Windows program, and off Windows. */
  offered: boolean;
  /** A folder of this app's own, emptied before and after every attempt. */
  directory: string;
  arch: string;
  fetch: (url: string, init: { redirect: "error"; signal: AbortSignal }) => Promise<Response>;
  host: DockerHost;
  onState: (state: DesktopDockerSetupState) => void;
}

/** Downloads Docker's installer, has Windows check and run it, and says where that stands. */
export class DockerSetup {
  private current: DesktopDockerSetupState;
  private abort: AbortController | null = null;

  constructor(private readonly deps: DockerSetupDeps) {
    this.current = {
      phase: deps.offered ? "idle" : "unavailable",
      message: null,
      done: 0,
      total: 0,
    };
    // An app closed while the installer ran leaves the file behind.
    if (deps.offered) void this.clear();
  }

  state(): DesktopDockerSetupState {
    return this.current;
  }

  /** Call only once the person agreed to install Docker Desktop. */
  start(): DesktopDockerSetupState {
    if (this.deps.offered && this.abort === null) {
      const abort = new AbortController();
      this.abort = abort;
      this.set("downloading");
      void this.run(abort.signal)
        .catch(() => this.fail("failed"))
        .finally(() => {
          this.abort = null;
        });
    }
    return this.current;
  }

  /** Stops the download or its check. Once Windows was asked to run the installer, it finishes. */
  cancel() {
    if (this.current.phase === "downloading" || this.current.phase === "checking")
      this.abort?.abort();
  }

  private set(
    phase: DesktopDockerSetupState["phase"],
    extra: Partial<DesktopDockerSetupState> = {},
  ) {
    this.current = { phase, message: null, done: 0, total: 0, ...extra };
    this.deps.onState(this.current);
  }

  private fail(problem: Problem) {
    this.set("failed", { message: problemMessage(problem) });
  }

  private clear() {
    // A running installer holds its file; the next attempt removes it.
    return bestEffort(
      "remove the Docker download",
      rm(this.deps.directory, { recursive: true, force: true }),
    );
  }

  private async run(signal: AbortSignal) {
    const { host, directory } = this.deps;
    try {
      if (await host.installerRunning()) return this.fail("already-installing");
      if (await host.virtualizationOff()) return this.fail("virtualization");
      await this.clear();
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const free = await host.freeBytes(directory);
      if (free !== null && free < NEEDED_FREE_BYTES) return this.fail("disk");
      const file = path.join(directory, INSTALLER_NAME);
      const problem = await this.download(file, signal);
      if (signal.aborted) return this.set("idle");
      if (problem !== null) return this.fail(problem);

      this.set("checking");
      const plan = installPlan(await host.wslReady());
      if (signal.aborted) return this.set("idle");
      const ran = await host.runInstaller({
        ...plan,
        file,
        signal,
        onLine: (line) => {
          if (line === "trusted") this.set(plan.elevate ? "permission" : "installing");
          if (line === "started") this.set("installing");
        },
      });
      if (signal.aborted) return this.set("idle");
      const outcome = installOutcome(ran.stdout, plan.elevate ? await host.wslReady() : true);
      if (outcome === "installed") this.set("installed");
      else if (outcome === "restart")
        this.set("restart", {
          message: t("Restart your computer, then open Lares. Setup carries on by itself."),
        });
      else this.fail(outcome);
    } finally {
      await this.clear();
    }
  }

  /** Saves the installer from Docker's download host alone; returns what went wrong, or null. */
  private async download(file: string, signal: AbortSignal): Promise<Problem | null> {
    const stalled = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stillArriving = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), STALL_MS);
    };
    try {
      stillArriving();
      // A redirect fails the request, so nothing can come from another host.
      const response = await this.deps.fetch(dockerDownloadUrl("win32", this.deps.arch), {
        redirect: "error",
        signal: AbortSignal.any([signal, stalled.signal]),
      });
      const total = Number(response.headers.get("content-length") ?? 0);
      if (response.status !== 200 || response.body === null || !(total > 0)) return "offline";
      this.set("downloading", { total });
      const handle = await open(file, "wx", 0o600);
      let done = 0;
      try {
        let shown = 0;
        for await (const chunk of response.body) {
          stillArriving();
          await handle.writeFile(chunk);
          done += chunk.byteLength;
          if (done - shown < PROGRESS_STEP_BYTES) continue;
          shown = done;
          this.set("downloading", { done, total });
        }
      } finally {
        await handle.close();
      }
      return done === total ? null : "offline";
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOSPC" ? "disk" : "offline";
    } finally {
      clearTimeout(timer);
    }
  }
}
