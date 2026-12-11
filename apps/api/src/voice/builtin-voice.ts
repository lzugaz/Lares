import { KOKORO_DEFAULT_VOICE, KOKORO_VOICE_PROVIDER_ID, kokoroSpeechUrl } from "@rakazo/adapters";

/**
 * The voice an install speaks with when nothing is connected: Kokoro on this computer, with no
 * account or key. Only synthesis, since Kokoro does not transcribe. A deployment's own voice and
 * any connection a member made come first.
 */
export function builtinVoice(operation: "synthesize" | "transcribe" = "synthesize") {
  if (operation !== "synthesize" || !kokoroSpeechUrl()) return undefined;
  return {
    cred: { provider: KOKORO_VOICE_PROVIDER_ID, voiceId: KOKORO_DEFAULT_VOICE, speechModel: "" },
    apiKey: KOKORO_VOICE_PROVIDER_ID,
    linked: false,
    deployment: false,
  };
}
