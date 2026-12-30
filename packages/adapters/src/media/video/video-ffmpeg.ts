// Pictures from a video, taken with ffmpeg on this computer. The file is someone else's, so every
// call is an argument list (never a shell), reads local files only, opens only video containers,
// and has a limit on its time, its input and what it writes.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { VIDEO_MAX_SECONDS } from "@lares/contracts";
import { getLogger } from "@lares/logging";

const run = promisify(execFile);
/** Never the whole error: it carries the command, with the file's temporary path. */
const reasonOf = (error: unknown) =>
  String((error as { code?: unknown }).code ?? (error as { signal?: unknown }).signal ?? "failed");

/** The longest video looked at. Longer than a composer sends, for files that arrive other ways. */
const VIDEO_READ_MAX_SECONDS = 2 * VIDEO_MAX_SECONDS;
/** 8K. A header claiming more is refused before any frame is decoded. */
const MAX_PIXELS = 7680 * 4320;
const FRAME_MAX_EDGE = 768;
const FRAME_TIMEOUT_MS = 20_000;
const SCAN_TIMEOUT_MS = 45_000;
const OUTPUT_LIMIT = 2 * 1024 * 1024;
/** How different two half-second samples are when the picture changed. */
const SCENE_CHANGE = 0.3;
/** Only files, and only the containers videos come in: a playlist could name other files. */
const LOCAL_VIDEO = [
  ["-protocol_whitelist", "file"],
  ["-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"],
].flat();
const INPUT = ["-nostdin", "-hide_banner", "-threads", "2", ...LOCAL_VIDEO];

interface VideoInfo {
  seconds: number;
  hasSound: boolean;
}

/** What the file says it is, or null when it is no video that can be read within the limits. */
export async function probeVideo(file: string, signal?: AbortSignal): Promise<VideoInfo | null> {
  const options = { signal, timeout: FRAME_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT };
  const { stdout } = await run(
    "ffprobe",
    ["-v", "error", ...LOCAL_VIDEO]
      .concat(["-show_entries", "stream=codec_type,width,height:format=duration"])
      .concat(["-of", "json", file]),
    options,
  );
  const probe = JSON.parse(stdout) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    format?: { duration?: string };
  };
  const stream = probe.streams?.find((entry) => entry.codec_type === "video");
  const pixels = (stream?.width ?? 0) * (stream?.height ?? 0);
  if (!pixels || pixels > MAX_PIXELS) return null;
  // A browser's recording states no length, so its packets are counted through.
  const seconds = Number(probe.format?.duration) || (await countSeconds(file, signal));
  if (!(seconds > 0 && seconds <= VIDEO_READ_MAX_SECONDS)) return null;
  const hasSound = probe.streams?.some((entry) => entry.codec_type === "audio") === true;
  return { seconds, hasSound };
}

async function countSeconds(file: string, signal?: AbortSignal): Promise<number> {
  const { stderr } = await run(
    "ffmpeg",
    [...INPUT, "-t", String(VIDEO_READ_MAX_SECONDS + 1), "-i", file].concat([
      "-map",
      "0:v:0",
      "-c",
      "copy",
      "-f",
      "null",
      "-",
    ]),
    { signal, timeout: SCAN_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT },
  );
  const last = [...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].at(-1);
  return last ? Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]) : 0;
}

/** When the picture changes, in order. A clip too slow to scan gets evenly spread frames only. */
export async function sceneChanges(file: string, signal?: AbortSignal): Promise<number[]> {
  const filter = `fps=2,scale=160:-2,select='gt(scene,${SCENE_CHANGE})',showinfo`;
  try {
    const { stderr } = await run(
      "ffmpeg",
      [...INPUT, "-t", String(VIDEO_READ_MAX_SECONDS), "-i", file].concat([
        "-an",
        "-vf",
        filter,
        "-f",
        "null",
        "-",
      ]),
      { signal, timeout: SCAN_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT },
    );
    return [...stderr.matchAll(/pts_time:(\d+(?:\.\d+)?)/g)].map((match) => Number(match[1]));
  } catch (error) {
    signal?.throwIfAborted();
    getLogger().warn("video scene scan failed", { reason: reasonOf(error) });
    return [];
  }
}

/**
 * The times to look at: the middle of equal parts of the clip, plus the moments just after the
 * picture changes, never more than `ceiling`.
 */
export function frameTimes(
  from: number,
  to: number,
  changes: readonly number[],
  ceiling: number,
): number[] {
  const span = to - from;
  const even = Math.min(Math.max(2, Math.ceil(span / 15) + 2), Math.ceil(ceiling * 0.6));
  const times = Array.from({ length: even }, (_, index) => from + (span * (index + 0.5)) / even);
  const apart = span / (ceiling * 2);
  const within = changes.map((at) => at + 0.25).filter((at) => at > from && at < to);
  // Each time the change furthest from what is already looked at, so a busy part of the clip
  // does not take every place.
  const distance = (at: number) => Math.min(...times.map((other) => Math.abs(other - at)));
  while (times.length < ceiling && within.length) {
    const next = within.reduce((best, at) => (distance(at) > distance(best) ? at : best));
    if (distance(next) < apart) break;
    times.push(next);
  }
  return times.sort((a, b) => a - b);
}

export interface VideoFrame {
  seconds: number;
  data: Uint8Array;
}

/** One JPEG at each time. A time the decoder cannot show is left out. */
export async function grabFrames(
  file: string,
  dir: string,
  times: readonly number[],
  signal?: AbortSignal,
): Promise<VideoFrame[]> {
  const frames: VideoFrame[] = [];
  const scale = `scale='min(${FRAME_MAX_EDGE},iw)':'min(${FRAME_MAX_EDGE},ih)':force_original_aspect_ratio=decrease`;
  for (const [index, seconds] of times.entries()) {
    const target = path.join(dir, `frame-${index}.jpg`);
    try {
      await run(
        "ffmpeg",
        [...INPUT, "-ss", seconds.toFixed(2), "-i", file, "-an", "-frames:v", "1"].concat([
          "-vf",
          scale,
          "-q:v",
          "5",
          "-fs",
          String(OUTPUT_LIMIT),
          target,
        ]),
        { signal, timeout: FRAME_TIMEOUT_MS, maxBuffer: OUTPUT_LIMIT },
      );
      frames.push({ seconds, data: new Uint8Array(await readFile(target)) });
    } catch (error) {
      signal?.throwIfAborted();
      // Without ffmpeg no later time works either.
      if ((error as NodeJS.ErrnoException).code === "ENOENT" && !frames.length) throw error;
      getLogger().warn("video frame not read", { reason: reasonOf(error) });
    }
  }
  return frames;
}
