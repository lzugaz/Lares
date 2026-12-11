// Bot voice on a Mac: Kokoro-82M on the CPU, served by Kokoro-FastAPI in its own VM of the
// computer runtime and published on loopback only. The same image and digest as the Compose
// stack; the model is part of the image, so nothing else is fetched.
import type { RunDocker } from "./docker-cli.js";

export const KOKORO_CONTAINER = "rakazo-kokoro";
export const KOKORO_IMAGE =
  "ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0@sha256:f54c5960c2b9387f6349080a9944f8bc7e8cdb98a4ef9238cb0b0f9ff9795f44";
export const KOKORO_CONTAINER_PORT = 8880;
const PLATFORM = "linux/arm64";
const INSPECT_TIMEOUT_MS = 60_000;
const PULL_TIMEOUT_MS = 60 * 60_000;
const MEMORY = "2g";

type Probe = (
  args: string[],
  timeoutMs: number,
  onLine?: (line: string) => void,
) => ReturnType<RunDocker>;

/**
 * Leaves the voice VM created, with its image fetched, publishing `port`. An image already
 * present is not fetched again; a VM on another port is replaced. Starting it is the caller's.
 */
export async function prepareSpeechVm(input: {
  port: number;
  signal: AbortSignal;
  output: (line: string) => void;
  probe: Probe;
  inspect: () => Promise<{ running: boolean; port: number | undefined } | null>;
  command: (args: string[]) => Promise<void>;
}): Promise<void> {
  const { port, signal } = input;
  const present = await input.probe(["image", "inspect", KOKORO_IMAGE], INSPECT_TIMEOUT_MS);
  if (present.code !== 0) {
    input.output("Downloading the Kokoro voice (about 1 GB, once).");
    const pulled = await input.probe(
      ["image", "pull", "--platform", PLATFORM, "--progress", "plain", KOKORO_IMAGE],
      PULL_TIMEOUT_MS,
      input.output,
    );
    if (pulled.code !== 0) throw new Error(`pulling the voice image exited with ${pulled.code}`);
  }
  const existing = await input.inspect();
  if (signal.aborted) return;
  if (existing?.running || (existing && existing.port !== port)) {
    await input.command(["stop", "--time", "10", KOKORO_CONTAINER]);
  }
  if (existing && existing.port !== port) await input.command(["rm", KOKORO_CONTAINER]);
  if (existing === null || existing.port !== port) {
    await input.command([
      "create",
      "--name",
      KOKORO_CONTAINER,
      "--platform",
      PLATFORM,
      "--publish",
      `127.0.0.1:${port}:${KOKORO_CONTAINER_PORT}`,
      "--memory",
      MEMORY,
      KOKORO_IMAGE,
    ]);
  }
}
