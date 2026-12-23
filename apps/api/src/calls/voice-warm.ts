import type { Actor } from "@lares/contracts";
import type { VoiceDeps } from "./voice.js";
import {
  catalogEntry,
  loadDefaultVoiceCredential,
  SPEAK_TIMEOUT_MS,
  voiceContext,
  voiceProviderFor,
} from "./voice.js";

/** Half a second of silence as a WAV file: enough to make a server load its model. */
function silentWav(): Uint8Array {
  const samples = 8_000;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  return new Uint8Array(wav);
}

/**
 * Makes the speech models a call will use load before its first turn. Only servers that need no
 * key are asked: they run alongside this one, so the request costs nothing and reaches no one.
 */
export async function warmVoice(deps: VoiceDeps, actor: Actor) {
  const context = voiceContext(actor, AbortSignal.timeout(SPEAK_TIMEOUT_MS));
  const local = async (operation: "synthesize" | "transcribe") => {
    const target = await loadDefaultVoiceCredential(
      deps,
      actor,
      undefined,
      context.signal,
      operation,
    );
    if (!target || target.deployment || !catalogEntry(target.cred.provider)?.keyless) return null;
    return { ...target, provider: await voiceProviderFor(deps, target.cred.provider) };
  };
  const [speech, recognition] = await Promise.all([local("synthesize"), local("transcribe")]);
  await Promise.all([
    speech?.cred.voiceId &&
      speech.provider.synthesize(
        { text: "Hi.", voiceId: speech.cred.voiceId, apiKey: speech.apiKey },
        context,
      ),
    recognition?.provider.transcribe?.(
      { audio: silentWav(), mimeType: "audio/wav", apiKey: recognition.apiKey },
      context,
    ),
  ]);
}
