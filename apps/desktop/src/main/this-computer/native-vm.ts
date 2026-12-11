// An optional helper service on a Mac (the voice, the decision engine): its own VM of the computer
// runtime, created from a published image and publishing one port on loopback only.
import type { RunDocker } from "./docker-cli.js";

export interface HelperVm {
  /** The service and log name. */
  name: string;
  container: string;
  image: string;
  containerPort: number;
  memory: string;
  /** Replaces the image's entrypoint, with `command` as its arguments. */
  entrypoint?: string;
  command?: string[];
  env?: Record<string, string>;
  /** Said once before an image is fetched; null when the VM is skipped without a word. */
  download: string | null;
  /** Prefixes the reason the VM could not start; null keeps that reason out of the output. */
  failure: string | null;
}

const PLATFORM = "linux/arm64";
const INSPECT_TIMEOUT_MS = 60_000;
const PULL_TIMEOUT_MS = 60 * 60_000;

export type Probe = (
  args: string[],
  timeoutMs: number,
  onLine?: (line: string) => void,
) => ReturnType<RunDocker>;

/**
 * Leaves the VM created, with its image fetched, publishing `port`. An image already present is
 * not fetched again; a VM on another port is replaced. Starting it is the caller's.
 */
export async function prepareVm(
  vm: HelperVm,
  input: {
    port: number;
    signal: AbortSignal;
    output: (line: string) => void;
    probe: Probe;
    inspect: () => Promise<{ running: boolean; port: number | undefined } | null>;
    command: (args: string[]) => Promise<void>;
  },
): Promise<void> {
  const { port, signal } = input;
  const present = await input.probe(["image", "inspect", vm.image], INSPECT_TIMEOUT_MS);
  if (present.code !== 0) {
    if (vm.download !== null) input.output(vm.download);
    const pulled = await input.probe(
      ["image", "pull", "--platform", PLATFORM, "--progress", "plain", vm.image],
      PULL_TIMEOUT_MS,
      vm.download === null ? undefined : input.output,
    );
    if (pulled.code !== 0)
      throw new Error(`pulling the ${vm.name} image exited with ${pulled.code}`);
  }
  const existing = await input.inspect();
  if (signal.aborted) return;
  if (existing?.running || (existing && existing.port !== port)) {
    await input.command(["stop", "--time", "10", vm.container]);
  }
  if (existing && existing.port !== port) await input.command(["rm", vm.container]);
  if (existing === null || existing.port !== port) {
    await input.command([
      "create",
      "--name",
      vm.container,
      "--platform",
      PLATFORM,
      "--publish",
      `127.0.0.1:${port}:${vm.containerPort}`,
      "--memory",
      vm.memory,
      ...Object.entries(vm.env ?? {}).flatMap(([key, value]) => ["--env", `${key}=${value}`]),
      ...(vm.entrypoint ? ["--entrypoint", vm.entrypoint] : []),
      vm.image,
      ...(vm.command ?? []),
    ]);
  }
}

/** The VM named `container`, whether it runs and the host port it publishes `containerPort` on; null when absent. */
export async function inspectPublished(
  run: RunDocker,
  cli: string,
  container: string,
  containerPort: number,
  options: Parameters<RunDocker>[2],
): Promise<{ running: boolean; port: number | undefined } | null> {
  const result = await run(cli, ["inspect", container], options);
  if (result.code !== 0) {
    if (/not found/i.test(result.stderr)) return null;
    throw new Error(`container inspect exited with code ${result.code}: ${result.stderr.trim()}`);
  }
  const [record] = JSON.parse(result.stdout || "[]") as {
    configuration?: { publishedPorts?: { containerPort?: number; hostPort?: number }[] };
    status?: { state?: string };
  }[];
  if (!record) return null;
  return {
    running: record.status?.state === "running",
    port: record.configuration?.publishedPorts?.find(
      (entry) => entry.containerPort === containerPort,
    )?.hostPort,
  };
}
