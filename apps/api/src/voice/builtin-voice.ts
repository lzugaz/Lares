import {
  KOKORO_DEFAULT_VOICE,
  KOKORO_VOICE_PROVIDER_ID,
  kokoroSpeechUrl,
  localTranscriptionAvailable,
  WHISPER_VOICE_PROVIDER_ID,
} from "@lares/adapters";

/**
 * What an install uses when nothing is connected, both running on this computer with no account
 * or key: Kokoro speaks and Whisper transcribes. A deployment's own voice and any connection a
 * member made come first, and Whisper also covers a connection that cannot transcribe.
 */
export function builtinVoice(operation: "synthesize" | "transcribe" = "synthesize") {
  if (operation === "transcribe") {
    return localTranscriptionAvailable()
      ? {
          cred: { provider: WHISPER_VOICE_PROVIDER_ID, voiceId: "", speechModel: "" },
          apiKey: WHISPER_VOICE_PROVIDER_ID,
          linked: false,
          deployment: false,
        }
      : undefined;
  }
  if (!kokoroSpeechUrl()) return undefined;
  return {
    cred: { provider: KOKORO_VOICE_PROVIDER_ID, voiceId: KOKORO_DEFAULT_VOICE, speechModel: "" },
    apiKey: KOKORO_VOICE_PROVIDER_ID,
    linked: false,
    deployment: false,
  };
}
