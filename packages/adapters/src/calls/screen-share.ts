import type { AgentInputImage, AgentRunRequest } from "@lares/adapter-kit";
import type { ScreenShareRefusal } from "@lares/core";
import { createScreenFrameHold, screenShareGate } from "@lares/core";
import { servedLocally } from "../models/endpoints/openai-compatible-url.js";
import { modelAcceptsImageInput } from "../models/model-vision.js";
import { screenShareTurnNote } from "./screen-share.prompt.js";

/**
 * The frames of every share this process serves, in memory only. A frame is read by the sharer's
 * own next turn in the same chat and is never written to the database, a file or a log.
 */
export const screenShareFrames = createScreenFrameHold();

/** One share is one person in one chat. */
export function screenShareKey(userId: string, threadId: string): string {
  return `${userId}:${threadId}`;
}

type ScreenModel = Pick<AgentRunRequest["model"], "provider" | "id" | "baseUrl" | "acceptsImages">;

/** Why this model may not see the screen, or undefined when it may. */
export function screenShareRefusal(
  model: ScreenModel,
  privacyMode: boolean,
): ScreenShareRefusal | undefined {
  const verdict = screenShareGate({
    acceptsImages: modelAcceptsImageInput(model.provider, model.id, model.acceptsImages),
    privacyMode,
    servedLocally: servedLocally(model),
  });
  return verdict.ok ? undefined : verdict.reason;
}

/**
 * What a turn adds while its person shares their screen: the newest frames, and one line saying
 * what they are. Nothing when the share is off or the model may not see it.
 */
export function screenShareTurn(
  scope: { userId: string; threadId: string },
  model: ScreenModel,
  privacyMode: boolean,
): { images: AgentInputImage[]; note: string } | undefined {
  const frames = screenShareFrames.latest(screenShareKey(scope.userId, scope.threadId));
  if (!frames.length || screenShareRefusal(model, privacyMode)) return undefined;
  return {
    images: frames.map((frame, index) => ({
      name: `screen-${index + 1}.jpg`,
      mimeType: frame.mimeType,
      data: frame.data,
    })),
    note: screenShareTurnNote(frames.length),
  };
}
