// Checking for room on a Windows computer before a release is downloaded. Docker keeps everything
// in one virtual disk file that grows on the Windows drive and does not shrink by itself: on a
// full drive its engine dies while unpacking and may not come back.
import { bestEffort } from "@lares/logging";
import type { TimedDocker } from "./docker-layers.js";
import { newBytes, repositoryOf } from "./docker-layers.js";
import { removeImagesBeforeUpdate } from "./release-images.js";

const GIB = 1024 ** 3;
/** Kept free beyond what is downloaded; more than the point where a download is cancelled. */
const HEADROOM_BYTES = 2.5 * GIB;
/** A download stops here, above the largest layer's 1.5 GB of unpacking between two looks. */
const STOP_DOWNLOAD_BYTES = 2 * GIB;
/** With less free than this, Docker cannot run. */
export const FULL_DISK_BYTES = GIB;
/**
 * Enough to try an update whose new part is unknown: an older release is here, so most of it
 * may be shared, and the download is still cancelled before the drive fills.
 */
const TRY_UPDATE_BYTES = 4 * GIB;
const WATCH_MS = 2_000;

/**
 * What each image takes on disk, measured with `docker images` on v0.1.18: its download and its
 * unpacked files, both of which Docker keeps. Used when the registry cannot say which layers are
 * new, so shared layers are counted again and it errs toward asking for more.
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
  docker: TimedDocker;
}

/** The free space a download of the missing images asks for. */
async function neededBytes(missing: string[], { docker }: RoomInput): Promise<number> {
  const { bytes, unknown } = await newBytes(missing, docker);
  let guessed = 0;
  let updating = false;
  for (const image of unknown) {
    const older = await docker(["image", "ls", repositoryOf(image), "--format", "{{.Tag}}"]);
    if (older.code === 0 && older.stdout.trim() !== "") updating = true;
    else guessed += imageBytes(image);
  }
  const needed = bytes + guessed > 0 ? bytes + guessed + HEADROOM_BYTES : 0;
  return updating ? Math.max(needed, TRY_UPDATE_BYTES) : needed;
}

/**
 * When the missing images would not fit, removes older releases' images and answers with what the
 * drive is short of. Space freed inside Docker's disk file is not counted: nothing shows that
 * Docker writes there before it grows the file. Null when there is room, or Windows does not say.
 */
export async function makeRoom(
  input: RoomInput,
): Promise<{ needed: number; available: number } | null> {
  const missing: string[] = [];
  for (const image of input.images) {
    const here = await input.docker(["image", "inspect", "--format", "{{.Id}}", image]);
    if (here.code !== 0) missing.push(image);
  }
  if (missing.length === 0) return null;
  const needed = await neededBytes(missing, input);
  const free = await input.freeBytes();
  if (free === null || free >= needed) return null;
  await removeImagesBeforeUpdate({ tag: input.tag, docker: input.docker });
  // Removing images can take shared layers with them, so what is new is worked out again.
  const still = await neededBytes(missing, input);
  const available = await input.freeBytes();
  return available === null || available >= still ? null : { needed: still, available };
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
    if (free !== null && free !== undefined && free < STOP_DOWNLOAD_BYTES) full.abort();
  };
  const timer = setInterval(() => void bestEffort("read free disk space", look()), WATCH_MS);
  try {
    const result = await run(AbortSignal.any([signal, full.signal]));
    return { result, full: full.signal.aborted };
  } finally {
    clearInterval(timer);
  }
}
