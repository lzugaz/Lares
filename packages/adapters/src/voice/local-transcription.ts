import { totalmem } from "node:os";
import { LocalSpeechVoiceProvider } from "../providers/voice/local-speech/local-speech-voice.js";
import {
  WHISPER_VOICE_PROVIDER_ID,
  WhisperVoiceProvider,
  whisperTranscriptionUrl,
  whisperVoice,
} from "../providers/voice/openai-compatible/whisper-voice.js";
import type { VoiceProviderDefinition } from "./voice-provider-descriptor.js";

type SpeechEnv = {
  LARES_LOCAL_TRANSCRIPTION_URL?: string;
  LARES_SPEECH_MODELS_DIR?: string;
  LARES_PREVIOUS_TRANSCRIPTION_URL?: string;
  LARES_TRANSCRIPTION_ENGINE?: string;
};

const GIB = 1024 ** 3;
/** Below this the previous server keeps transcribing. Docker on a 16 GB computer has more. */
const BUILT_IN_MEMORY = 7 * GIB;
/** From here both models stay loaded. */
const BOTH_MODELS_MEMORY = 12 * GIB;
const IDLE_UNLOAD_MS = 15 * 60_000;

/** The memory this server can use: the computer's, or its container's limit when that is less. */
function serverMemory(): number {
  const limit = process.constrainedMemory();
  return limit > 0 ? Math.min(limit, totalmem()) : totalmem();
}

/**
 * The one rule for which transcriber runs. `LARES_TRANSCRIPTION_ENGINE` (`builtin` or `server`)
 * overrides it; without a previous server there is nothing to fall back to.
 */
export function usesBuiltInEngine(source: SpeechEnv = process.env, memory = serverMemory()) {
  const choice = source.LARES_TRANSCRIPTION_ENGINE?.trim();
  if (choice === "builtin") return true;
  const previous = Boolean(source.LARES_PREVIOUS_TRANSCRIPTION_URL?.trim());
  if (choice === "server") return !previous;
  return memory >= BUILT_IN_MEMORY || !previous;
}

/** The speech server that transcribes, or undefined when the API does it itself. */
export function transcriptionServerUrl(source: SpeechEnv = process.env): string | undefined {
  const named = whisperTranscriptionUrl(source);
  if (named || !speechModelsDir(source) || usesBuiltInEngine(source)) return named;
  return source.LARES_PREVIOUS_TRANSCRIPTION_URL?.trim();
}

/** Where this install keeps speech models, or undefined when it runs none of its own. */
function speechModelsDir(source: SpeechEnv = process.env): string | undefined {
  return source.LARES_SPEECH_MODELS_DIR?.trim() || undefined;
}

/** Whether this computer transcribes: with its own models, or a speech server the stack names. */
export function localTranscriptionAvailable(source: SpeechEnv = process.env): boolean {
  return whisperTranscriptionUrl(source) !== undefined || speechModelsDir(source) !== undefined;
}

/**
 * The built-in transcriber, when this install runs it. A speech server set in
 * `LARES_LOCAL_TRANSCRIPTION_URL` is used instead.
 */
export function localTranscriber(
  source: SpeechEnv = process.env,
): LocalSpeechVoiceProvider | undefined {
  const dir = speechModelsDir(source);
  if (!dir || whisperTranscriptionUrl(source) || !usesBuiltInEngine(source)) return undefined;
  // compat-shim(after v0.23.0): the Speaches server of earlier releases, until the models are here.
  const previous = source.LARES_PREVIOUS_TRANSCRIPTION_URL?.trim();
  return new LocalSpeechVoiceProvider(WHISPER_VOICE_PROVIDER_ID, {
    dir,
    holdsOne: serverMemory() < BOTH_MODELS_MEMORY,
    idleMs: IDLE_UNLOAD_MS,
    previous: previous
      ? new WhisperVoiceProvider({ baseUrl: previous, install: false })
      : undefined,
  });
}

/** Keeps the id earlier releases recorded consent and costs under. */
export const localTranscriptionVoice: VoiceProviderDefinition = {
  ...whisperVoice,
  create: () =>
    localTranscriber() ?? new WhisperVoiceProvider({ baseUrl: transcriptionServerUrl() }),
};
