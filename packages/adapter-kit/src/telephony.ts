import type { AdapterDescriptor } from "./types.js";

/** Where a call's audio goes: a WebSocket URL on this deployment, plus values it echoes back. */
export interface PhoneStreamTarget {
  url: string;
  /** Returned unchanged in the stream's `start` event. Keep each under 400 characters. */
  parameters: Record<string, string>;
}

export interface PlacePhoneCallRequest {
  /** E.164 numbers. `from` must be a number this account owns. */
  from: string;
  to: string;
  stream: PhoneStreamTarget;
  /** Receives the provider's call status callbacks; see `verifyWebhook`. */
  statusUrl: string;
  /** The provider hangs up after this long connected, whatever the server does. */
  timeLimitSeconds: number;
  /** How long to let it ring before giving up as unanswered. */
  ringSeconds: number;
}

/** What a status callback says about a call. */
export interface PhoneCallObservation {
  externalId: string;
  status: "ringing" | "answered" | "completed" | "busy" | "no_answer" | "failed" | "canceled";
  durationSeconds?: number;
}

/** One message from a call's media socket, in provider-neutral form. */
export type PhoneMediaEvent =
  | { type: "start"; streamId: string; callExternalId: string; parameters: Record<string, string> }
  /** Base64 G.711 μ-law at 8 kHz from the far end. */
  | { type: "audio"; payload: string }
  /** A key the far end pressed. */
  | { type: "keys"; digits: string }
  | { type: "stop" };

/** Reads and writes the provider's media socket messages. */
export interface PhoneMediaCodec {
  parse(message: string): PhoneMediaEvent | undefined;
  /** Base64 G.711 μ-law at 8 kHz to play on the call. */
  audio(streamId: string, payload: string): string;
  /** Drops audio queued for playback, so speech stops when the far end talks over it. */
  clear(streamId: string): string;
  /** Sends key presses (0-9, *, #) as tones on the call. */
  keys(streamId: string, digits: string): string;
}

/**
 * A deployment-wide phone network account. The deployment owns the numbers; each user who
 * places a call gets one of their own, bought when their first call is approved.
 */
export interface TelephonyProvider {
  describe(): AdapterDescriptor<{ offline?: boolean }>;
  /** Buys a voice number; calls to it fetch `voiceUrl`, which answers with `inboundResponse`. */
  buyNumber(
    input: { voiceUrl: string },
    signal: AbortSignal,
  ): Promise<{ externalId: string; number: string }>;
  releaseNumber(externalId: string, signal: AbortSignal): Promise<void>;
  placeCall(request: PlacePhoneCallRequest, signal: AbortSignal): Promise<{ externalId: string }>;
  /** Points a live call's audio at a new stream without hanging up, e.g. after a process stops. */
  redirectCall(externalId: string, stream: PhoneStreamTarget, signal: AbortSignal): Promise<void>;
  hangUp(externalId: string, signal: AbortSignal): Promise<void>;
  /** What a live call is doing now, or null once the provider no longer knows it. */
  getCall(externalId: string, signal: AbortSignal): Promise<PhoneCallObservation | null>;
  /** The response that answers a call to one of the numbers: a spoken message, then hang up. */
  inboundResponse(message: string): { contentType: string; body: string };
  /**
   * Checks a status callback. `url` is the full URL the provider was given, because some
   * providers sign it.
   */
  verifyWebhook(
    url: string,
    body: string,
    headers: Headers,
  ): PhoneCallObservation | "ignored" | "invalid";
  media: PhoneMediaCodec;
}

/** How one message to the owner should look; every field is optional. */
export interface OwnerContactOptions {
  /** The bot sending it, shown so the owner knows who is asking. */
  from?: string;
  /** A link the owner's device opens when they tap the message. */
  clickUrl?: string;
}

/**
 * A channel to the owner's own device, with its destination already bound. A phone provider
 * addresses an E.164 number; a push provider addresses a topic it holds, and ignores `to`.
 */
export interface OwnerContactProvider {
  describe(): AdapterDescriptor<{ text: boolean; call: boolean }>;
  /** Sends one text message to `to`. */
  sendText(
    to: string,
    body: string,
    signal: AbortSignal,
    options?: OwnerContactOptions,
  ): Promise<void>;
  /**
   * Gets the owner's attention urgently with the message: a phone provider rings `to` and speaks
   * it once; a push provider sends its loudest alert, since it cannot ring a phone.
   */
  placeCall(
    to: string,
    message: string,
    signal: AbortSignal,
    options?: OwnerContactOptions,
  ): Promise<void>;
}

/** What the owner enters to connect a phone provider. */
export interface OwnerContactCredentials {
  accountSid: string;
  authToken: string;
  /** The number texts and calls come from, as E.164. */
  fromNumber: string;
}

/** Where push notifications to the owner go: an ntfy server and the owner's own topic. */
export interface NtfyCredentials {
  /** The server's origin, e.g. `https://ntfy.sh`. */
  server: string;
  /** Anyone who knows it can read what is sent, so it is long and random. */
  topic: string;
  /** Bearer token for a protected server. */
  token?: string;
}
