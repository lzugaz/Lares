import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AdapterContext } from "@lares/adapter-kit";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadTurnVideos, withRecentTurnVideos } from "../../runs/turn/run-turn-videos.js";
import { frameTimes } from "./video-ffmpeg.js";
import { videoToolResult } from "./video-tool-result.js";
import { understandVideo, videoRangeFrames } from "./video-understanding.js";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const context = {
  operationId: "video",
  traceId: "video",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
} as AdapterContext;

describe("frameTimes", () => {
  it("adds the moments after the picture changes, up to the ceiling", () => {
    const times = frameTimes(0, 60, [9, 31, 32, 33, 50], 10);
    expect(times).toContain(9.25);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(
      frameTimes(
        0,
        600,
        Array.from({ length: 200 }, (_, i) => i * 3),
        10,
      ),
    ).toHaveLength(10);
  });
});

describe.skipIf(!hasFfmpeg)("understanding a video", () => {
  let dir = "";
  const clips: Record<string, Uint8Array> = {};

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), "lares-video-test-"));
    // Three seconds of one picture, three of another, with a tone for sound.
    const make = (name: string, codec: string[], sound: boolean) => {
      const file = path.join(dir, name);
      const inputs = ["color=c=red:s=320x240:d=3:r=10", "color=c=blue:s=320x240:d=3:r=10"];
      execFileSync("ffmpeg", [
        ...["-v", "error"],
        ...inputs.flatMap((input) => ["-f", "lavfi", "-i", input]),
        ...(sound ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=6"] : []),
        ...["-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]", "-map", "[v]"],
        ...(sound ? ["-map", "2:a"] : []),
        ...codec,
        file,
      ]);
      clips[name] = readFileSync(file);
    };
    make("h264.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p"], true);
    make("hevc.mov", ["-c:v", "libx265", "-x265-params", "log-level=none"], true);
    make("vp8.webm", ["-c:v", "libvpx"], false);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each(["h264.mp4", "hevc.mov", "vp8.webm"])(
    "takes small pictures from %s",
    async (name) => {
      const seen = await videoRangeFrames(clips[name]!, { ceiling: 8 }, context.signal);
      expect(seen?.seconds).toBeCloseTo(6, 0);
      expect(seen!.frames.length).toBeGreaterThan(1);
      expect(seen!.frames.length).toBeLessThanOrEqual(8);
      expect([...seen!.frames[0]!.data.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    },
    30_000,
  );

  it("gives the words with their times, and none for a clip without sound", async () => {
    const heard = await understandVideo(clips["h264.mp4"]!, async () => "hello there", context);
    expect(heard.words).toEqual([{ seconds: 0, text: "hello there" }]);
    const silent = await understandVideo(clips["vp8.webm"]!, async () => "never", context);
    expect(silent.words).toEqual([]);
  }, 30_000);

  it("reads nothing from a playlist posing as a video", async () => {
    const playlist = new TextEncoder().encode(
      `#EXTM3U\n#EXTINF:6,\n${path.join(dir, "h264.mp4")}\n#EXT-X-ENDLIST\n`,
    );
    expect(await videoRangeFrames(playlist, { ceiling: 4 }, context.signal)).toBeNull();
  }, 30_000);

  it("hands read_file the pictures of the seconds asked for", async () => {
    const args = { offset: 4, limit: 2 };
    const result = await videoToolResult(
      clips["h264.mp4"]!,
      "clip.mp4",
      args,
      true,
      context.signal,
    );
    const { details } = result as { details: { frameSeconds: number[] } };
    expect(details.frameSeconds.length).toBeGreaterThan(0);
    expect(details.frameSeconds.every((at) => at >= 4 && at <= 6)).toBe(true);
    const blind = await videoToolResult(
      clips["h264.mp4"]!,
      "clip.mp4",
      args,
      false,
      context.signal,
    );
    expect(blind).toHaveProperty("error");
  }, 30_000);

  const deps = () => ({
    prisma: {
      artifact: {
        findMany: async () => [{ id: "a1", storageKey: "key-a1", size: clips["h264.mp4"]!.length }],
      },
    } as never,
    artifacts: { get: async () => clips["h264.mp4"]! } as never,
    videoTranscriber: async () => "the meeting moved to Friday",
  });
  const block = {
    kind: "file" as const,
    artifactId: "a1",
    mimeType: "video/mp4",
    name: "clip.mp4",
    size: 1,
  };

  it("gives a seeing model pictures and words, and a text-only model words and the truth", async () => {
    const seeing = await loadTurnVideos(deps(), [block], context, { modelSeesImages: true });
    expect(seeing.images.length).toBeGreaterThan(1);
    expect(seeing.note).toContain("You have not watched it");
    expect(seeing.note).toContain("[0:00] the meeting moved to Friday");

    const blind = await loadTurnVideos(deps(), [block], context, { modelSeesImages: false });
    expect(blind.images).toEqual([]);
    expect(blind.note).toContain("you have not seen this video");
    expect(blind.note).toContain("the meeting moved to Friday");
  }, 30_000);

  it("keeps fewer pictures on later turns and drops the video from old ones", async () => {
    const turn = (id: string) => ({ id, role: "user" as const, content: id });
    const history = [turn("video"), turn("two"), turn("three")];
    const messages = [{ id: "video", blocks: [block] }];
    const recent = await withRecentTurnVideos(deps(), history, messages, context, {
      modelSeesImages: true,
    });
    expect(recent[0]!.images!.length).toBeLessThanOrEqual(4);
    expect(recent[0]!.content).toContain("Friday");
    const old = await withRecentTurnVideos(deps(), [...history, turn("four")], messages, context, {
      modelSeesImages: true,
    });
    expect(old[0]).toEqual(history[0]);
  }, 30_000);
});
