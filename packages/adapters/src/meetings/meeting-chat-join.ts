import type { Actor } from "@lares/contracts";
import { ClientError } from "@lares/core";
import { parseMeetingUrl } from "./meeting-link.js";
import type { MeetingService } from "./meeting-service.js";

const LINK = /https:\/\/[^\s<>()[\]"']+/g;

/** The meeting a link leads to, or undefined for anything else. */
function meetingKey(link: string) {
  try {
    const { platform, key } = parseMeetingUrl(link.replace(/[.,;:!?]+$/, ""));
    return `${platform}:${key}`;
  } catch (error) {
    if (error instanceof ClientError) return undefined;
    throw error;
  }
}

/**
 * Whether the person's own message holds this meeting's link. A link the bot found in an email, a
 * page or another bot's message is not a request to join.
 */
export function personSentLink(messageText: string, link: string) {
  const wanted = meetingKey(link);
  return Boolean(wanted) && (messageText.match(LINK) ?? []).some((it) => meetingKey(it) === wanted);
}

export type ChatMeetings = Pick<
  MeetingService,
  "enabled" | "unavailable" | "join" | "leave" | "list" | "useNotes"
>;

/** The person a run works for, as the meeting service knows them. */
export function meetingActor(run: { userId: string; spaceId: string }): Actor {
  return { userId: run.userId, spaceId: run.spaceId, email: "", isDeploymentOwner: false };
}
