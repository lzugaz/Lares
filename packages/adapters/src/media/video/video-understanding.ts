// What a bot gets of a video: a few frames spread over it and the words with their times.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AdapterContext } from "@lares/adapter-kit";
import { getLogger } from "@lares/logging";
import type { VideoFrame } from "./video-ffmpeg.js";
import { frameTimes, grabFrames, probeVideo, sceneChanges } from "./video-ffmpeg.js";
import type { SpokenPart, TranscribeWav } from "./video-words.js";
import { videoWords } from "./video-words.js";

/** The most frames one video gives the model. */
const VIDEO_FRAME_CEILING = 10;

interface VideoUnderstanding {
  seconds: number | null;
  frames: VideoFrame[];
  /** Null when the sound could not be transcribed. */
  words: SpokenPart[] | null;
}

async function inTempFile<T>(
  bytes: Uint8Array,
  work: (file: string, dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "lares-video-"));
  try {
    const file = path.join(dir, "video");
    await writeFile(file, bytes, { mode: 0o600 });
    return await work(file, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function warn(part: string, error: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  // The reason's kind only: a command line, the picture and the words never reach the log.
  const reason = (error as { code?: unknown }).code ?? (error as Error).name;
  getLogger().warn(`video ${part} not read`, { reason: String(reason) });
}

/** Frames from a time range of a video, and its length. */
export async function videoRangeFrames(
  bytes: Uint8Array,
  range: { from?: number; to?: number; ceiling: number },
  signal: AbortSignal,
): Promise<{ seconds: number; hasSound: boolean; frames: VideoFrame[] } | null> {
  try {
    return await inTempFile(bytes, async (file, dir) => {
      const info = await probeVideo(file, signal);
      if (!info) return null;
      const from = Math.min(Math.max(0, range.from ?? 0), Math.max(0, info.seconds - 1));
      const to = Math.min(info.seconds, Math.max(from + 0.5, range.to ?? info.seconds));
      const whole = from === 0 && to === info.seconds;
      const changes = whole ? await sceneChanges(file, signal) : [];
      const times = frameTimes(from, to, changes, range.ceiling);
      return { ...info, frames: await grabFrames(file, dir, times, signal) };
    });
  } catch (error) {
    warn("picture", error, signal);
    return null;
  }
}

export async function understandVideo(
  bytes: Uint8Array,
  transcribe: TranscribeWav | undefined,
  context: AdapterContext,
): Promise<VideoUnderstanding> {
  const seen = await videoRangeFrames(bytes, { ceiling: VIDEO_FRAME_CEILING }, context.signal);
  // A clip recorded with no microphone has no words, which is not a failure to hear it.
  let words: SpokenPart[] | null = seen && !seen.hasSound ? [] : null;
  if (transcribe && words === null) {
    try {
      words = await videoWords(bytes, transcribe, context);
    } catch (error) {
      warn("sound", error, context.signal);
    }
  }
  return { seconds: seen?.seconds ?? null, frames: seen?.frames ?? [], words };
}

/** Later turns ask about the same video again; this many are kept, newest used last. */
const KEPT = 12;
const kept = new Map<string, Promise<VideoUnderstanding>>();

/**
 * `understandVideo` once per stored file in this process. Words that could not be had yet, as
 * while the speech model downloads, are tried again.
 */
export function understandStoredVideo(
  key: string,
  read: () => Promise<Uint8Array>,
  transcribe: TranscribeWav | undefined,
  context: AdapterContext,
): Promise<VideoUnderstanding> {
  const found = kept.get(key);
  const result = found ?? read().then((bytes) => understandVideo(bytes, transcribe, context));
  kept.delete(key);
  kept.set(key, result);
  for (const oldest of kept.keys()) {
    if (kept.size <= KEPT) break;
    kept.delete(oldest);
  }
  if (!found) {
    const forget = () => {
      if (kept.get(key) === result) kept.delete(key);
    };
    void result.then((value) => {
      if (transcribe && value.words === null) forget();
    }, forget);
  }
  return result;
}
