import type { AgentToolExecutionResult } from "@lares/adapter-kit";
import { internalAgentToolResult } from "../../approvals/approval-effect.js";
import { IMAGE_MODEL_CANNOT_SEE } from "../tool-result-image.prompt.js";
import { VIDEO_UNREADABLE, videoRangeNote } from "./video.prompt.js";
import { videoRangeFrames } from "./video-understanding.js";

/** Frames one look at a time range gives. */
const RANGE_FRAMES = 6;

/** Stills from part of a video, for a closer look than the turn gave. */
export async function videoToolResult(
  bytes: Uint8Array,
  path: string,
  args: Record<string, unknown>,
  modelSeesImages: boolean,
  signal: AbortSignal,
): Promise<AgentToolExecutionResult | { error: string; path: string }> {
  if (!modelSeesImages) return { path, error: IMAGE_MODEL_CANNOT_SEE };
  // A video takes the line range's arguments as seconds.
  const positive = (value: unknown) => (Number(value) > 0 ? Number(value) : undefined);
  const from = positive(args.offset);
  const span = positive(args.limit);
  const to = span === undefined ? undefined : (from ?? 0) + span;
  const range = { from, to, ceiling: RANGE_FRAMES };
  const seen = await videoRangeFrames(bytes, range, signal);
  if (!seen?.frames.length) return { path, error: VIDEO_UNREADABLE };
  const details = {
    path,
    seconds: seen.seconds,
    frameSeconds: seen.frames.map((frame) => Math.round(frame.seconds * 10) / 10),
  };
  return internalAgentToolResult({
    kind: "agent_tool_result",
    content: [
      { type: "text", text: videoRangeNote(path, details.frameSeconds) },
      ...seen.frames.map((frame) => ({
        type: "image" as const,
        data: Buffer.from(frame.data).toString("base64"),
        mimeType: "image/jpeg" as const,
      })),
    ],
    details,
  });
}
