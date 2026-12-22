import type {
  AdapterContext,
  AdapterDescriptor,
  SpeechClip,
  VoiceCapabilities,
  VoiceInfo,
  VoiceProvider,
  VoiceSynthesizeRequest,
  VoiceVerifyResult,
} from "@lares/adapter-kit";
import type { VoiceProviderDefinition } from "../../../voice/voice-provider-descriptor.js";
import type { SpeechServerFailure } from "./openai-compatible-voice.js";
import {
  OpenAiCompatibleVoiceProvider,
  serializeOpenAiCompatibleVoiceSecret,
} from "./openai-compatible-voice.js";

export const KOKORO_VOICE_PROVIDER_ID = "kokoro";
/** The voice a Kokoro server speaks with until someone picks another. */
export const KOKORO_DEFAULT_VOICE = "af_heart";
/** The model id a Kokoro-FastAPI server serves. */
const KOKORO_MODEL = "kokoro";
/**
 * The local Kokoro server's /v1 address, or undefined when this install runs none. The stack
 * that runs it (the Compose file or the desktop app) sets `LARES_LOCAL_SPEECH_URL`.
 */
export function kokoroSpeechUrl(source: { LARES_LOCAL_SPEECH_URL?: string } = process.env) {
  return source.LARES_LOCAL_SPEECH_URL?.trim() || undefined;
}

/** The model is part of the server's image, so a failure is never a pending download. */
const FAILURE_MESSAGES: Record<SpeechServerFailure, string> = {
  unreachable: "The Kokoro voice service isn't running.",
  starting: "The Kokoro voice service is still starting. Try again in a minute.",
  error: "The Kokoro voice service returned an error.",
};

type KokoroEnv = { LARES_LOOPBACK_HOST?: string };

/** Only the Docker stacks, desktop included, set the loopback host. */
function recoveryHint(env: KokoroEnv): string {
  return env.LARES_LOOPBACK_HOST
    ? " If this keeps happening, restart Lares and check that Docker has enough memory."
    : " If this keeps happening, restart Lares.";
}

/**
 * Kokoro-82M (Apache 2.0) served by Kokoro-FastAPI on this computer. It speaks through the
 * OpenAI-compatible client, which already knows Kokoro's voice ids and language codes; this
 * only fixes the address and model, so the connection needs no key and no account. The
 * `apiKey` argument is ignored: the address comes from the stack, never from a user.
 */
export class KokoroVoiceProvider implements VoiceProvider {
  private readonly inner: OpenAiCompatibleVoiceProvider;
  private readonly secret: string | undefined;

  private readonly env: KokoroEnv;

  constructor(
    options: { baseUrl?: string; fetch?: typeof globalThis.fetch; env?: KokoroEnv } = {},
  ) {
    this.env = options.env ?? process.env;
    this.inner = new OpenAiCompatibleVoiceProvider({
      fetch: options.fetch,
      allowPrivateEndpoint: true,
      allowServiceName: true,
    });
    this.secret = options.baseUrl
      ? serializeOpenAiCompatibleVoiceSecret(
          { baseUrl: options.baseUrl, ttsModel: KOKORO_MODEL },
          undefined,
          { allowPrivate: true, allowServiceName: true },
        )
      : undefined;
  }

  describe(): AdapterDescriptor<VoiceCapabilities> {
    return {
      id: KOKORO_VOICE_PROVIDER_ID,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { catalog: true, synthesize: true, transcribe: false },
    };
  }

  async verify(_apiKey: string, context: AdapterContext): Promise<VoiceVerifyResult> {
    if (!this.secret) return { ok: false, message: "Kokoro is not set up on this server." };
    const result = await this.inner.probe(this.secret, context);
    if (result.ok) return { ok: true };
    const message = FAILURE_MESSAGES[result.failure ?? "error"];
    return { ok: false, message: `${message}${recoveryHint(this.env)}` };
  }

  async listVoices(_apiKey: string, context: AdapterContext): Promise<VoiceInfo[]> {
    return this.inner.listVoices(this.required(), context);
  }

  async synthesize(request: VoiceSynthesizeRequest, context: AdapterContext): Promise<SpeechClip> {
    return this.inner.synthesize({ ...request, apiKey: this.required() }, context);
  }

  private required(): string {
    if (!this.secret) throw new Error("Kokoro is not set up on this server.");
    return this.secret;
  }
}

export const kokoroVoice: VoiceProviderDefinition = {
  catalog: {
    name: "Kokoro",
    description: "Open voice that runs on this computer. No account or key.",
    transcribe: false,
    keyless: true,
    builtin: true,
  },
  listed: () => kokoroSpeechUrl() !== undefined,
  create: () => new KokoroVoiceProvider({ baseUrl: kokoroSpeechUrl() }),
};
