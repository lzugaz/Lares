import type { MeetingPlatform, MeetingStatus, MeetingTurn } from "@lares/contracts";
import type { AdapterDescriptor } from "./types.js";

export interface MeetingJoinRequest {
  sessionId: string;
  meetingUrl: string;
  platform: MeetingPlatform;
  botName: string;
  /** The person the bot takes notes for, named in the meeting. */
  onBehalfOf?: string;
  expiresAt: Date;
  mediaUrl?: string;
  /** The media page can process live speech and reply aloud. Disclose this on joining. */
  liveVoice?: boolean;
}

export interface MeetingObservation {
  externalId: string;
  sessionId?: string;
  status?: MeetingStatus;
  occurredAt: Date;
  recordingId?: string;
  transcriptId?: string;
  error?: MeetingObservationError;
}

export type MeetingObservationError =
  | "admission"
  | "capture"
  | "transcript"
  | "join"
  /** The meeting asked for a signed-in account, showed a CAPTCHA, or refused the guest. */
  | "signin"
  | "captcha"
  | "refused"
  /** The meeting was already over, the page lacked an expected step, or nobody spoke. */
  | "over"
  | "page"
  | "silent"
  | "computer";

/** Why this bot cannot join meetings on this install. */
type MeetingUnavailableReason = "computer" | "transcription";

export interface MeetingProvider {
  describe(): AdapterDescriptor<{
    platforms: readonly MeetingPlatform[];
    offline?: boolean;
    /**
     * The bot joins from its own computer. Nothing calls back, so the service keeps asking with
     * `get`; a bot is in one meeting at a time, and the service writes the notes itself.
     */
    local?: boolean;
  }>;
  /** Why this bot cannot join from here, or undefined when it can. */
  unavailable?(bot: {
    spaceId: string;
    userId: string;
    botId: string;
  }): Promise<MeetingUnavailableReason | undefined>;
  join(input: MeetingJoinRequest, signal: AbortSignal): Promise<MeetingObservation>;
  find(sessionId: string, signal: AbortSignal): Promise<MeetingObservation | null>;
  get(externalId: string, signal: AbortSignal): Promise<MeetingObservation | null>;
  leave(externalId: string, signal: AbortSignal): Promise<MeetingObservation | undefined>;
  requestTranscript(
    recordingId: string,
    signal: AbortSignal,
  ): Promise<{ id: string; ready: boolean }>;
  transcriptReady(transcriptId: string, signal: AbortSignal): Promise<boolean>;
  downloadTranscript(
    transcriptId: string,
    signal: AbortSignal,
    options?: { selfName?: string },
  ): Promise<MeetingTurn[]>;
  deleteRecording(recordingId: string, signal: AbortSignal): Promise<void>;
  verifyWebhook(body: string, headers: Headers): MeetingObservation | "ignored" | "invalid";
}

/** A definite rejection, so no meeting participant was created by this request. */
export class MeetingJoinRejected extends Error {
  constructor(readonly retryAfterMs?: number) {
    super("Meeting provider refused the join");
  }
}
