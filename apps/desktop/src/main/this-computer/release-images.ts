// Removes the images of releases this computer has moved past, once the new one is running. Only
// Lares's own repositories and `vX.Y.Z` tags, never a prune, never `--force`, never a volume. The
// release that ran before this one stays, so going back needs no download.
import { existsSync } from "node:fs";
import path from "node:path";
import { bestEffort, getLogger } from "@lares/logging";
import { readPrivateFile, writePrivateFile } from "../setup/setup-store.js";
import type { RunDockerResult } from "./docker-cli.js";
import {
  dockerSpawnEnv,
  resolveDockerBinary,
  runDocker,
  STACK_PROJECT_NAME,
  usesLocalDaemon,
} from "./docker-cli.js";
import { versionAtLeast } from "./mac-runtime.js";

const REGISTRY = "ghcr.io/lzugaz/lares";
const APP_IMAGE = `${REGISTRY}/app`;
const DOCKER_IMAGES = [
  APP_IMAGE,
  ...["computer", "laya", "updater"].map((n) => `${REGISTRY}/${n}`),
];
const VM_IMAGES = [`${REGISTRY}/computer`, `${REGISTRY}/laya`];
/** The releases that ran here, newest first: what "the one before this" means. */
const HEALTHY_RELEASES_FILE = ".healthy-releases";
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const TIMEOUT_MS = 120_000;

type Cli = (args: string[]) => Promise<RunDockerResult>;

/** Records `tag` as running and returns the release recorded before it. */
async function previousRelease(dir: string, tag: string): Promise<string | undefined> {
  const file = path.join(dir, HEALTHY_RELEASES_FILE);
  const stored = (await readPrivateFile(file, 256))?.split("\n").filter(Boolean) ?? [];
  if (stored[0] === tag) return stored[1];
  await writePrivateFile(file, [tag, ...stored.slice(0, 1)].join("\n"));
  return stored[0];
}

const version = (tag: string) => tag.slice(1);

const olderReleaseTags = (tags: string[], current: string) =>
  tags.filter(
    (tag) =>
      RELEASE_TAG.test(tag) && tag !== current && versionAtLeast(version(current), version(tag)),
  );

/**
 * Release tags older than `current`, less the one to keep: the release that ran before, or the
 * newest older one present where none was recorded. Newer and hand-made tags are never listed.
 */
function obsoleteReleaseTags(
  tags: string[],
  current: string,
  previous: string | undefined,
): string[] {
  const older = olderReleaseTags(tags, current);
  const newest = older.reduce<string | undefined>(
    (best, tag) => (best && versionAtLeast(version(best), version(tag)) ? best : tag),
    undefined,
  );
  const kept = previous && older.includes(previous) ? previous : newest;
  return older.filter((tag) => tag !== kept);
}

const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim() !== "");

async function remove(cli: Cli, args: string[], reference: string) {
  const removed = await cli([...args, reference]);
  if (removed.code === 0) getLogger().info("removed an old release image", { reference });
  else
    getLogger().warn("could not remove an old release image", {
      reference,
      reason: removed.stderr.trim(),
    });
}

/** Docker's copy of This computer. */
export async function removeOldDockerImages(input: { tag: string; dir: string; docker: Cli }) {
  const { tag, dir, docker } = input;
  if (!RELEASE_TAG.test(tag)) return;
  // Only a release seen running retires an older one.
  const running = await docker([
    "ps",
    "-q",
    "--filter",
    `label=com.docker.compose.project=${STACK_PROJECT_NAME}`,
    "--filter",
    `ancestor=${APP_IMAGE}:${tag}`,
  ]);
  if (running.code !== 0 || running.stdout.trim() === "") return;
  const previous = await previousRelease(dir, tag);
  await removeUnused(docker, (tags) => obsoleteReleaseTags(tags, tag, previous));
}

/**
 * Before a release is pulled onto a full disk: every older release that no container uses, also
 * the one kept for going back. The one that runs now has containers, so it stays.
 */
export async function removeImagesBeforeUpdate({ tag, docker }: { tag: string; docker: Cli }) {
  if (!RELEASE_TAG.test(tag)) return;
  await removeUnused(docker, (tags) => olderReleaseTags(tags, tag));
}

async function removeUnused(docker: Cli, obsolete: (tags: string[]) => string[]) {
  const users = (reference: string) =>
    docker(["ps", "-a", "-q", "--filter", `ancestor=${reference}`]);
  const containers = await docker([
    "ps",
    "-a",
    "--format",
    '{{.Label "com.docker.compose.project"}}\t{{.Label "lares.managed"}}\t{{.Image}}',
  ]);
  if (containers.code !== 0) return;
  // Another Lares install on this Docker has its own idea of which releases it needs.
  const shared = lines(containers.stdout).some((line) => {
    const [project, managed, image = ""] = line.split("\t");
    if (project === STACK_PROJECT_NAME || (project === "" && managed === "true")) return false;
    return image.startsWith(`${REGISTRY}/`);
  });
  if (shared) return;
  for (const image of DOCKER_IMAGES) {
    const listed = await docker(["image", "ls", image, "--format", "{{.Tag}}"]);
    if (listed.code !== 0) continue;
    for (const old of obsolete(lines(listed.stdout))) {
      const reference = `${image}:${old}`;
      const used = await users(reference);
      // A stopped computer keeps its image until it is next started and replaced.
      if (used.code !== 0 || used.stdout.trim() !== "") continue;
      await remove(docker, ["image", "rm"], reference);
    }
  }
}

/** The Mac stack's copy, in the computer runtime's own image store. */
export async function removeOldVmImages(input: { tag: string; dir: string; cli: Cli }) {
  const { tag, dir, cli } = input;
  if (!RELEASE_TAG.test(tag)) return;
  const previous = await previousRelease(dir, tag);
  const listed = await cli(["image", "list", "--quiet"]);
  const containers = await cli(["list", "--all", "--format", "json"]);
  if (listed.code !== 0 || containers.code !== 0) return;
  const records: { configuration?: { image?: { reference?: string } } }[] = JSON.parse(
    containers.stdout || "[]",
  );
  const used = records.map((record) => record.configuration?.image?.reference);
  // A VM whose image cannot be told apart could be using any of them.
  if (used.some((reference) => !reference)) return;
  const references = lines(listed.stdout);
  for (const image of VM_IMAGES) {
    const tags = references
      .filter((reference) => reference.startsWith(`${image}:`))
      .map((reference) => reference.slice(image.length + 1));
    for (const old of obsoleteReleaseTags(tags, tag, previous)) {
      const reference = `${image}:${old}`;
      if (!used.includes(reference)) await remove(cli, ["image", "delete"], reference);
    }
  }
}

/** Runs the Docker cleanup with the app's own Docker CLI, one at a time and never loudly. */
export function createDockerImageTidier(stackDir: string, tag: string): () => Promise<void> {
  let running: Promise<void> | null = null;
  const tidy = async () => {
    // A daemon on another computer is not ours to tidy.
    if (!usesLocalDaemon(process.env)) return;
    const binary = resolveDockerBinary(process.platform, process.env, existsSync);
    if (binary === null) return;
    const env = dockerSpawnEnv(process.platform, process.env, binary, {});
    await removeOldDockerImages({
      tag,
      dir: stackDir,
      docker: (args) => runDocker(binary, args, { cwd: stackDir, env, timeoutMs: TIMEOUT_MS }),
    });
  };
  return () => {
    running ??= bestEffort("remove old release images", tidy()).finally(() => {
      running = null;
    });
    return running;
  };
}
