import type {
  AdapterContext,
  AdapterDescriptor,
  SpeechClip,
  VoiceCapabilities,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceTranscribeRequest,
  VoiceVerifyResult,
} from "@lares/adapter-kit";
import { bestEffort } from "@lares/logging";
import { dispatcherFetch } from "../../../network/undici-fetch.js";
import type { VoiceProviderDefinition } from "../../../voice/voice-provider-descriptor.js";
import {
  OpenAiCompatibleVoiceProvider,
  serializeOpenAiCompatibleVoiceSecret,
} from "./openai-compatible-voice.js";

export const WHISPER_VOICE_PROVIDER_ID = "whisper";
/**
 * The model the local server transcribes with: Whisper small (about 244 million parameters,
 * multilingual, MIT), in the faster-whisper format Speaches serves. The server downloads it
 * the first time it is asked for, once.
 */
export const WHISPER_MODEL = "Systran/faster-whisper-small";

/**
 * The local Whisper server's /v1 address, or undefined when this install runs none. The stack
 * that runs it (the Compose file or the desktop app) sets `LARES_LOCAL_TRANSCRIPTION_URL`.
 */
export function whisperTranscriptionUrl(
  source: { LARES_LOCAL_TRANSCRIPTION_URL?: string } = process.env,
) {
  return source.LARES_LOCAL_TRANSCRIPTION_URL?.trim() || undefined;
}

const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
/** Model downloads in flight by address, so concurrent first requests fetch it once. */
const downloads = new Map<string, Promise<void>>();

/**
 * Speaches answers 404 "not installed locally" until its model has been fetched, and fetches only
 * when asked. On that answer, ask once (sharing the download) and send the request again once.
 */
function installingFetch(next: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await next(input, init);
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (response.status !== 404 || !url.pathname.endsWith("/audio/transcriptions")) return response;
    if (
      !(
        await response
          .clone()
          .text()
          .catch(() => "")
      ).includes("not installed")
    )
      return response;
    const target = `${url.origin}${url.pathname.replace(/\/audio\/transcriptions$/, "/models")}/${WHISPER_MODEL}`;
    let download = downloads.get(target);
    if (!download) {
      download = next(target, { method: "POST", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
        .then(async (installed) => {
          if (installed.body)
            await bestEffort("discard the model download answer", installed.body.cancel());
          if (!installed.ok) throw new Error("Whisper could not download its model.");
        })
        .finally(() => downloads.delete(target));
      downloads.set(target, download);
    }
    await download;
    return next(input, init);
  };
}

/**
 * Whisper small served by Speaches on this computer, through the OpenAI-compatible client's
 * `/audio/transcriptions` route. It transcribes only and is never offered as a voice to pick:
 * it is what transcribes when no connected provider does. The `apiKey` argument is ignored:
 * the address comes from the stack, never from a user.
 */
export class WhisperVoiceProvider implements VoiceProvider {
  private readonly inner: OpenAiCompatibleVoiceProvider;
  private readonly secret: string | undefined;

  constructor(
    options: { baseUrl?: string; fetch?: typeof globalThis.fetch; install?: boolean } = {},
  ) {
    const fetcher = options.fetch ?? dispatcherFetch;
    this.inner = new OpenAiCompatibleVoiceProvider({
      // `install: false` only uses a model the server already has.
      fetch: options.install === false ? fetcher : installingFetch(fetcher),
      allowPrivateEndpoint: true,
      allowServiceName: true,
    });
    this.secret = options.baseUrl
      ? serializeOpenAiCompatibleVoiceSecret(
          { baseUrl: options.baseUrl, sttModel: WHISPER_MODEL },
          undefined,
          { allowPrivate: true, allowServiceName: true },
        )
      : undefined;
  }

  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: WHISPER_VOICE_PROVIDER_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: false, synthesize: false, transcribe: true },
    };
  }

  async verify(_apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    if (!this.secret) return { ok: false, message: "Whisper is not set up on this server." };
    const result = await this.inner.verify(this.secret, context);
    return result.ok
      ? result
      : {
          ok: false,
          message: "Whisper is not answering yet. It is starting; try again shortly.",
        };
  }

  async listVoices(): Promise<VoiceInfo[]> {
    return [];
  }

  async synthesize(_request: VoiceSynthesizeRequest): Promise<SpeechClip> {
    throw new Error("Whisper transcribes only.");
  }

  async transcribe(request: VoiceTranscribeRequest, context: AdapterContext) {
    if (!this.secret) throw new Error("Whisper is not set up on this server.");
    return this.inner.transcribe({ ...request, apiKey: this.secret }, context);
  }
}

export const whisperVoice: VoiceProviderDefinition = {
  catalog: {
    name: "Whisper",
    description: "Open transcription that runs on this computer. No account or key.",
    transcribe: true,
    keyless: true,
  },
  transcribeOnly: true,
  listed: () => false,
  create: () => new WhisperVoiceProvider({ baseUrl: whisperTranscriptionUrl() }),
};
