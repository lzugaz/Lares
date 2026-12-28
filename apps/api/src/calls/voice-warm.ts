import {
  localTranscriber,
  transcriptionServerUrl,
  WHISPER_VOICE_PROVIDER_ID,
  WhisperVoiceProvider,
} from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import { retry } from "@lares/core";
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

/** How long one success counts as the transcriber still holding its model. */
const LOADED_FOR_MS = 5 * 60_000;
/** The speech server may still be starting, or downloading its model, when the API does. */
const STARTUP_ATTEMPTS = 40;
const STARTUP_RETRY_MS = 15_000;

let loadedAt = Number.NEGATIVE_INFINITY;
let loading: Promise<void> | undefined;

/**
 * Runs `load` unless the transcriber was just warmed or is warming now. Warming a loaded model
 * again is not free: the run would sit in front of the recording the person is about to send.
 */
export function warmTranscriber(load: () => Promise<unknown>): Promise<void> {
  if (loading) return loading;
  if (Date.now() - loadedAt < LOADED_FOR_MS) return Promise.resolve();
  loading = load()
    .then(() => {
      loadedAt = Date.now();
    })
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

/** Downloads and loads the local transcriber when the API starts, so no one waits for it. */
export async function warmLocalTranscriber(
  signal: AbortSignal,
  env: NodeJS.ProcessEnv = process.env,
) {
  const context = { operationId: "voice-warm", traceId: "voice-warm", spaceId: "", userId: "" };
  const builtIn = localTranscriber(env);
  const server = transcriptionServerUrl(env);
  if (!builtIn && !server) return;
  const load = builtIn
    ? () => builtIn.prepare(signal, env.LARES_PREVIOUS_SPEECH_CACHE_DIR?.trim() || undefined)
    : () =>
        warmTranscriber(() =>
          new WhisperVoiceProvider({ baseUrl: server }).transcribe(
            { audio: silentWav(), mimeType: "audio/wav", language: "en", apiKey: "" },
            { ...context, signal },
          ),
        );
  await retry(load, {
    attempts: STARTUP_ATTEMPTS,
    delayMs: STARTUP_RETRY_MS,
    retryable: () => true,
    signal,
  });
}

/**
 * Makes the speech models a call will use load before its first turn. Only servers that need no
 * key are asked: they run alongside this one, so the request costs nothing and reaches no one.
 */
export async function warmVoice(
  deps: VoiceDeps,
  actor: Actor,
  { listeningOnly = false, language }: { listeningOnly?: boolean; language?: string } = {},
) {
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
  const [speech, recognition] = await Promise.all([
    listeningOnly ? null : local("synthesize"),
    local("transcribe"),
  ]);
  const listen = () =>
    recognition?.provider.transcribe?.(
      {
        audio: silentWav(),
        mimeType: "audio/wav",
        language: language ?? "en",
        apiKey: recognition.apiKey,
      },
      context,
    ) ?? Promise.resolve();
  await Promise.all([
    speech?.cred.voiceId &&
      speech.provider.synthesize(
        { text: "Hi.", voiceId: speech.cred.voiceId, apiKey: speech.apiKey },
        context,
      ),
    recognition &&
      // The built-in engine only loads on silence, and must load again after being freed.
      (recognition.cred.provider === WHISPER_VOICE_PROVIDER_ID && !localTranscriber()
        ? warmTranscriber(listen)
        : listen()),
  ]);
}
