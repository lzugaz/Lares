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
};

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
  if (!dir || whisperTranscriptionUrl(source)) return undefined;
  // compat-shim(after v0.23.0): the Speaches server of earlier releases, until the models are here.
  const previous = source.LARES_PREVIOUS_TRANSCRIPTION_URL?.trim();
  return new LocalSpeechVoiceProvider(WHISPER_VOICE_PROVIDER_ID, {
    dir,
    previous: previous
      ? new WhisperVoiceProvider({ baseUrl: previous, install: false })
      : undefined,
  });
}

/** Keeps the id earlier releases recorded consent and costs under. */
export const localTranscriptionVoice: VoiceProviderDefinition = {
  ...whisperVoice,
  create: () =>
    localTranscriber() ?? new WhisperVoiceProvider({ baseUrl: whisperTranscriptionUrl() }),
};
