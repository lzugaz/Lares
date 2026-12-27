import type { VoiceAccountErrorCode } from "@lares/contracts";
import type { AdapterContext } from "./types.js";

export interface VoiceInfo {
  id: string;
  label: string;
  description?: string;
}

export interface VoiceModelInfo {
  id: string;
  label: string;
}

/** Provider evidence only; no transcript, audio or credentials. */
export interface VoiceUsage {
  model: string;
  unit: "characters" | "seconds" | "tokens";
  units: number;
  inputTokens?: number;
  outputTokens?: number;
  inputAudioTokens?: number;
  inputTextTokens?: number;
}

export interface SpeechClip {
  providerRequestId?: string;
  usage?: VoiceUsage;
  bytes: Uint8Array;
  mimeType: "audio/mpeg" | "audio/wav" | "audio/ogg";
  /** The voice actually used, when the provider substituted one for the requested voice. */
  voiceId?: string;
}

export interface VoiceCapabilities {
  catalog: boolean;
  synthesize: boolean;
  transcribe: boolean;
  /** The provider can filter its listed voices by language. */
  languages?: boolean;
  /** The provider can hold a live speech-to-speech session; see `openRealtimeSession`. */
  realtime?: boolean;
  /** A browser can join such a session directly; see `openLiveCall`. */
  liveCall?: boolean;
}

/** A function the realtime model may call during a session. */
export interface RealtimeVoiceTool {
  name: string;
  description: string;
  /** JSON Schema for the arguments object. */
  parameters: Record<string, unknown>;
}

export type RealtimeVoiceEvent =
  /** Base64 G.711 μ-law at 8 kHz to play. */
  | { type: "audio"; payload: string }
  /** The far end started talking: stop playing what is queued. */
  | { type: "speech_started" }
  /** A finished line of speech: the model's own (`agent`) or the far end's (`party`). */
  | { type: "transcript"; speaker: "agent" | "party"; text: string }
  | { type: "tool_call"; callId: string; name: string; arguments: string }
  /** The session ended; `error` says why when it was not closed on purpose. */
  | { type: "closed"; error?: string };

export interface RealtimeVoiceSessionRequest {
  apiKey: string;
  /** Without one, the adapter uses its default realtime model. */
  model?: string;
  voiceId?: string;
  instructions: string;
  tools: RealtimeVoiceTool[];
  /** BCP-47 language the call is expected in, as a transcription hint. */
  language?: string;
  /** Called for each event, in order. Audio both ways is base64 G.711 μ-law at 8 kHz. */
  onEvent: (event: RealtimeVoiceEvent) => void;
  signal?: AbortSignal;
}

/** A live speech-to-speech session with a realtime model. */
export interface RealtimeVoiceSession {
  /** Base64 G.711 μ-law at 8 kHz from the far end. */
  appendAudio(payload: string): void;
  /** Adds text the model reads as an instruction from its operator, then lets it reply. */
  instruct(text: string): void;
  /** Answers a `tool_call`; `respond` lets the model speak after reading it. */
  toolResult(callId: string, output: string, respond: boolean): void;
  close(): Promise<void>;
}

/**
 * What a live call reports. The caller's browser carries the audio; only text and control
 * reach the server.
 */
export type LiveCallEvent =
  | Extract<RealtimeVoiceEvent, { type: "speech_started" | "tool_call" | "closed" }>
  /** The caller's finished words. */
  | { type: "heard"; text: string }
  /**
   * The model's finished line. `report` marks a line it said because `instruct` asked for it,
   * and `interrupted` one the caller cut off.
   */
  | { type: "said"; text: string; report: boolean; interrupted: boolean }
  /**
   * The model finished a reply. Every `heard` and `tool_call` of that turn came before it;
   * `spoke` says whether it said anything aloud.
   */
  | { type: "turn_done"; spoke: boolean };

export interface LiveCallRequest {
  apiKey: string;
  model?: string;
  voiceId?: string;
  instructions: string;
  tools: RealtimeVoiceTool[];
  /** The browser's WebRTC session description. */
  offer: string;
  onEvent: (event: LiveCallEvent) => void;
  signal?: AbortSignal;
}

/** A live call the browser is connected to and the server controls. */
export interface LiveCall extends Pick<RealtimeVoiceSession, "instruct" | "toolResult" | "close"> {
  /** Names the call to the provider, so any server process can end it. */
  ref: string;
  /** The session description the browser completes its connection with. */
  answer: string;
}

export interface VoiceVerifyResult {
  ok: boolean;
  message?: string;
  /** Set when the provider refused the account, as a request with the key would be. */
  code?: VoiceAccountErrorCode;
}

export interface VoiceSynthesizeRequest {
  text: string;
  voiceId: string;
  apiKey: string;
  /**
   * Connection speech model, for providers whose catalog entry sets `speechModel`. Without
   * one, each adapter uses its own default.
   */
  model?: string;
  signal?: AbortSignal;
}

export interface VoiceTranscribeRequest {
  model?: string;
  audio: Uint8Array;
  mimeType: string;
  apiKey: string;
  /**
   * Language of the recording, as a BCP-47 tag or an ISO 639-1 code. Providers treat it
   * as a hint: Fish Audio guesses when it is missing, and a wrong guess turns speech in
   * one language into lookalike words of another.
   */
  language?: string;
  signal?: AbortSignal;
}

/** What a voice provider adds when it can hold live calls. */
export interface LiveCalling {
  /** Starts a live call a browser joins over WebRTC. The key stays on the server. */
  openLiveCall?(request: LiveCallRequest, context: AdapterContext): Promise<LiveCall>;
  /** Ends a live call by its `ref`, for a process that does not hold it. */
  endLiveCall?(apiKey: string, ref: string, context: AdapterContext): Promise<void>;
}
