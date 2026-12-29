// A video attached to a turn reaches the model as a few frames and the words with their times.
// Like pictures, it stops costing tokens once the chat has moved on.
import type { AdapterContext, AgentRunRequest } from "@lares/adapter-kit";
import type { MessageBlock } from "@lares/contracts";
import { attachmentLimitFor, isAttachmentVideoMimeType, videoClock } from "@lares/contracts";
import { getLogger } from "@lares/logging";
import type { VideoSight } from "../../media/video/video.prompt.js";
import { videoNote } from "../../media/video/video.prompt.js";
import type { VideoFrame } from "../../media/video/video-ffmpeg.js";
import { understandStoredVideo } from "../../media/video/video-understanding.js";
import type { TranscribeWav } from "../../media/video/video-words.js";
import { localVideoTranscriber } from "../../media/video/video-words.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";

/** How far back, in user turns, a video is still given to the model. */
const RECENT_VIDEO_TURNS = 3;
/** Frames a video keeps after its own turn. */
const HISTORY_FRAMES = 4;

type FileBlock = Extract<MessageBlock, { kind: "file" }>;
type TurnImage = NonNullable<AgentRunRequest["currentTurnImages"]>[number];
type VideoDeps = Pick<ExecutorDeps, "prisma" | "artifacts" | "maxUploadSizeBytes"> & {
  videoTranscriber?: TranscribeWav;
};
interface VideoRoom {
  modelSeesImages: boolean;
  /** Images the model's connection still takes. */
  maxImages?: number;
}

const videoBlocks = (blocks: MessageBlock[] | undefined): FileBlock[] =>
  (blocks ?? []).filter(
    (block): block is FileBlock =>
      block.kind === "file" && isAttachmentVideoMimeType(block.mimeType),
  );

/** `count` of the frames, spread evenly. */
function spread(frames: VideoFrame[], count: number): VideoFrame[] {
  if (frames.length <= count) return frames;
  return Array.from(
    { length: Math.max(0, count) },
    (_, index) => frames[Math.floor(((index + 0.5) * frames.length) / count)]!,
  );
}

export async function loadTurnVideos(
  deps: VideoDeps,
  blocks: MessageBlock[] | undefined,
  context: AdapterContext,
  room: VideoRoom & { framesPerTurn?: number },
): Promise<{ images: TurnImage[]; note: string }> {
  const videos = videoBlocks(blocks);
  const images: TurnImage[] = [];
  const notes: string[] = [];
  const { artifacts } = deps;
  if (!artifacts || !videos.length) return { images, note: "" };
  const rows = await deps.prisma.artifact.findMany({
    where: { id: { in: videos.map((block) => block.artifactId) }, spaceId: context.spaceId },
    select: { id: true, storageKey: true, size: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  const transcribe = deps.videoTranscriber ?? localVideoTranscriber();
  let left = Math.min(room.maxImages ?? Number.POSITIVE_INFINITY, room.framesPerTurn ?? 16);
  for (const [index, block] of videos.entries()) {
    const row = byId.get(block.artifactId);
    if (!row || row.size > attachmentLimitFor(block.mimeType, deps.maxUploadSizeBytes)) continue;
    try {
      const video = await understandStoredVideo(
        row.storageKey,
        () => artifacts.get(row.storageKey, context),
        transcribe,
        context,
      );
      const share = Math.ceil(left / (videos.length - index));
      const frames = room.modelSeesImages ? spread(video.frames, share) : [];
      left -= frames.length;
      for (const frame of frames) {
        images.push({
          name: `${block.name} at ${videoClock(frame.seconds)}`,
          mimeType: "image/jpeg",
          data: frame.data,
        });
      }
      const sight: VideoSight = !room.modelSeesImages
        ? "model_cannot_see"
        : frames.length
          ? "frames"
          : "unreadable";
      notes.push(
        videoNote({
          name: block.name,
          seconds: video.seconds,
          sight,
          frameTimes: frames.map((frame) => frame.seconds),
          words: video.words,
        }),
      );
    } catch (error) {
      if (context.signal.aborted) throw error;
      getLogger().warn("video not read", { reason: (error as Error).name });
      notes.push(
        videoNote({
          name: block.name,
          seconds: null,
          sight: "unreadable",
          frameTimes: [],
          words: null,
        }),
      );
    }
  }
  return { images, note: notes.join("\n\n") };
}

export async function withRecentTurnVideos(
  deps: VideoDeps,
  history: AgentRunRequest["history"],
  messages: ReadonlyArray<{ id: string; blocks: MessageBlock[] }>,
  context: AdapterContext,
  options: VideoRoom & { skipMessageId?: string | null },
): Promise<AgentRunRequest["history"]> {
  const blocksById = new Map(messages.map((message) => [message.id, message.blocks]));
  const next = [...history];
  let maxImages = options.maxImages;
  let turns = 0;
  for (let index = next.length - 1; index >= 0 && turns < RECENT_VIDEO_TURNS; index -= 1) {
    const entry = next[index]!;
    if (entry.role !== "user") continue;
    turns += 1;
    if (!entry.id || entry.id === options.skipMessageId) continue;
    const loaded = await loadTurnVideos(deps, blocksById.get(entry.id), context, {
      modelSeesImages: options.modelSeesImages,
      maxImages,
      framesPerTurn: HISTORY_FRAMES,
    });
    if (!loaded.note) continue;
    if (maxImages !== undefined) maxImages -= loaded.images.length;
    next[index] = {
      ...entry,
      content: `${entry.content}\n\n${loaded.note}`,
      ...(loaded.images.length ? { images: [...(entry.images ?? []), ...loaded.images] } : {}),
    };
  }
  return next;
}
