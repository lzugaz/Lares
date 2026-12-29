// What a release really adds to Docker's disk: the registry says which layers each missing image
// is made of, and layers an image here already has, from any repository, cost nothing more.
import type { RunDockerResult } from "./docker-cli.js";

export type TimedDocker = (args: string[], timeoutMs?: number) => Promise<RunDockerResult>;

/** A slow or unreachable registry must not hold the start; every lookup shares this. */
const LOOKUP_LIMIT_MS = 20_000;
/** Image ids per `docker image inspect`, well inside the Windows command line limit. */
const INSPECT_BATCH = 100;

/**
 * Bytes on disk, download and unpacked files together, for each byte of a compressed layer.
 * Measured with `docker images`: app 3.76 GB for 630 MB, computer 2.67 GB for 730 MB, the
 * speech and database images 3.2 to 3.9 times their download.
 */
const diskFactor = (reference: string) => (reference.includes("/lares/app") ? 6 : 4);

/** "host/name:tag@sha256:..." without its tag and digest. */
export const repositoryOf = (reference: string) => reference.split("@")[0]!.replace(/:[^:/]*$/, "");

/** Every layer chain already here: a layer is stored once for each different stack below it. */
async function localLayers(docker: TimedDocker) {
  const chains = new Set<string>();
  const diffs = new Set<string>();
  const listed = await docker(["image", "ls", "--all", "--quiet", "--no-trunc"]);
  if (listed.code !== 0) return null;
  const ids = [...new Set(listed.stdout.split(/\s+/).filter(Boolean))];
  for (let at = 0; at < ids.length; at += INSPECT_BATCH) {
    const inspected = await docker([
      "image",
      "inspect",
      "--format",
      "{{json .RootFS.Layers}}",
      ...ids.slice(at, at + INSPECT_BATCH),
    ]);
    if (inspected.code !== 0) return null;
    for (const line of inspected.stdout.split(/\r?\n/).filter(Boolean)) {
      const layers = JSON.parse(line) as string[] | null;
      for (const [index, diff] of (layers ?? []).entries()) {
        diffs.add(diff);
        chains.add(layers!.slice(0, index + 1).join(" "));
      }
    }
  }
  return { chains, diffs };
}

interface Layer {
  chain: string;
  diff: string;
  size: number;
  factor: number;
}

/** One image's layers for this engine's architecture, or null when the registry does not say. */
async function remoteLayers(reference: string, arch: string, docker: TimedDocker) {
  const read = async (args: string[]): Promise<unknown> => {
    const result = await docker(["buildx", "imagetools", "inspect", ...args]);
    return result.code === 0 ? JSON.parse(result.stdout) : null;
  };
  type Manifest = {
    layers?: { size?: unknown }[];
    manifests?: { digest: string; platform?: { os?: string; architecture?: string } }[];
  };
  let pinned = reference;
  let manifest = (await read(["--raw", reference])) as Manifest | null;
  if (manifest?.manifests) {
    const found = manifest.manifests.find(
      (entry) => entry.platform?.os === "linux" && entry.platform.architecture === arch,
    );
    if (!found) return null;
    pinned = `${repositoryOf(reference)}@${found.digest}`;
    manifest = (await read(["--raw", pinned])) as Manifest | null;
  }
  const config = (await read([pinned, "--format", "{{json .Image}}"])) as {
    rootfs?: { diff_ids?: string[] };
  } | null;
  const diffs = config?.rootfs?.diff_ids;
  const sizes = manifest?.layers?.map((layer) => layer.size);
  if (!diffs || !sizes || diffs.length !== sizes.length) return null;
  if (!sizes.every((size) => typeof size === "number")) return null;
  const factor = diskFactor(reference);
  return diffs.map(
    (diff, index): Layer => ({
      chain: diffs.slice(0, index + 1).join(" "),
      diff,
      size: sizes[index] as number,
      factor,
    }),
  );
}

/**
 * The bytes the missing images add, each new layer counted once. Images the registry or Docker
 * could not describe are left in `unknown`.
 */
export async function newBytes(
  images: string[],
  docker: TimedDocker,
): Promise<{ bytes: number; unknown: string[] }> {
  const deadline = Date.now() + LOOKUP_LIMIT_MS;
  const limited: TimedDocker = async (args) => {
    const left = deadline - Date.now();
    if (left <= 0) return { code: 124, stdout: "", stderr: "" };
    return docker(args, left);
  };
  const unknown: string[] = [];
  let bytes = 0;
  try {
    const here = await localLayers(limited);
    const version = await limited(["version", "--format", "{{.Server.Arch}}"]);
    const arch = version.code === 0 ? version.stdout.trim() : "";
    if (!here || arch === "") return { bytes, unknown: images };
    for (const image of images) {
      const layers = await remoteLayers(image, arch, limited).catch(noAnswer);
      if (!layers) {
        unknown.push(image);
        continue;
      }
      for (const { chain, diff, size, factor } of layers) {
        if (here.chains.has(chain)) continue;
        // A layer whose content is here on another stack is unpacked again, not downloaded.
        bytes += size * (here.diffs.has(diff) ? factor - 1 : factor);
        here.chains.add(chain);
        here.diffs.add(diff);
      }
    }
  } catch (error) {
    noAnswer(error);
    return { bytes: 0, unknown: images };
  }
  return { bytes, unknown };
}

/** Output of an unexpected shape, as from a different Docker: the fixed table is used instead. */
function noAnswer(error: unknown): null {
  if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
  console.warn("Could not read image layers", error.name);
  return null;
}
