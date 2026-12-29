// Checking for room on a Windows computer before a release is downloaded. Docker keeps everything
// in one virtual disk file that grows on the Windows drive and does not shrink by itself: on a
// full drive its engine dies while unpacking and may not come back.
import { bestEffort } from "@lares/logging";
import type { RunDockerResult } from "./docker-cli.js";
import { removeImagesBeforeUpdate } from "./release-images.js";

/** Kept free for what unpacking and the running stack write besides the images. */
const HEADROOM_BYTES = 1e9;
/** With less free than this, Docker's disk file cannot safely grow. */
export const FULL_DISK_BYTES = 1e9;
const WATCH_MS = 5_000;

/**
 * What each image takes on disk, measured with `docker images` on v0.1.18: its download and its
 * unpacked files, both of which Docker keeps. Layers shared with images already here are counted
 * again, so this errs toward asking for more.
 */
const IMAGE_BYTES: [repository: string, bytes: number][] = [
  ["ghcr.io/lzugaz/lares/app", 3.8e9],
  ["ghcr.io/lzugaz/lares/computer", 2.7e9],
  ["ghcr.io/lzugaz/lares/laya", 1.8e9],
  ["kokoro", 4.9e9],
  ["speaches", 3.1e9],
  ["postgres", 0.7e9],
  ["searxng", 0.4e9],
  ["busybox", 0.01e9],
];
const OTHER_IMAGE_BYTES = 0.5e9;

const imageBytes = (reference: string) =>
  IMAGE_BYTES.find(([repository]) => reference.includes(repository))?.[1] ?? OTHER_IMAGE_BYTES;

interface RoomInput {
  images: string[];
  tag: string;
  /** Free bytes on the Windows drive that holds Docker's disk file; null when unknown. */
  freeBytes: () => Promise<number | null>;
  docker: (args: string[]) => Promise<RunDockerResult>;
}

/**
 * When the missing images would not fit, removes older releases' images and answers with what the
 * drive is short of. Space freed inside Docker's disk file is not counted: nothing shows that
 * Docker writes there before it grows the file. Null when there is room, or Windows does not say.
 */
export async function makeRoom(
  input: RoomInput,
): Promise<{ needed: number; available: number } | null> {
  let needed = 0;
  for (const image of input.images) {
    const here = await input.docker(["image", "inspect", "--format", "{{.Id}}", image]);
    if (here.code !== 0) needed += imageBytes(image);
  }
  if (needed === 0) return null;
  needed += HEADROOM_BYTES;
  const free = await input.freeBytes();
  if (free === null || free >= needed) return null;
  await removeImagesBeforeUpdate({ tag: input.tag, docker: input.docker });
  const available = await input.freeBytes();
  return available === null || available >= needed ? null : { needed, available };
}

/** Runs a download, and cancels it once the drive is nearly full. */
export async function stopWhenFull<T>(
  freeBytes: (() => Promise<number | null>) | undefined,
  signal: AbortSignal,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<{ result: T; full: boolean }> {
  const full = new AbortController();
  const look = async () => {
    const free = await freeBytes?.();
    if (free !== null && free !== undefined && free < FULL_DISK_BYTES) full.abort();
  };
  const timer = setInterval(() => void bestEffort("read free disk space", look()), WATCH_MS);
  try {
    const result = await run(AbortSignal.any([signal, full.signal]));
    return { result, full: full.signal.aborted };
  } finally {
    clearInterval(timer);
  }
}
