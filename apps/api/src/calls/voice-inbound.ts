import { MAX_TRANSCRIBE_BYTES } from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import { hasCredentialVoiceConsent } from "../voice/credential-consent.js";
import { hasDeploymentVoiceConsent } from "../voice/deployment-consent.js";
import { TRANSCRIBE, withSpeechCost } from "../voice/operator-cost.js";
import type { VoiceDeps } from "./voice.js";
import {
  loadDefaultVoiceCredential,
  voiceContext,
  voiceProviderFor,
  withVoiceConnection,
} from "./voice.js";

/**
 * Transcribes inbound messaging audio (for example a Telegram voice note) with
 * the bot owner's default voice connection, as the app's dictation does. Null
 * when no provider can transcribe or the audio is too large; the caller treats
 * a throw the same way, so the file is delivered without a transcript.
 */
export async function transcribeInboundVoice(
  deps: VoiceDeps,
  owner: Pick<Actor, "userId" | "spaceId">,
  input: { audio: Uint8Array; mimeType: string; signal?: AbortSignal },
): Promise<string | null> {
  if (input.audio.byteLength > MAX_TRANSCRIBE_BYTES) return null;
  const loaded = await loadDefaultVoiceCredential(
    deps,
    owner,
    undefined,
    input.signal,
    "transcribe",
  );
  if (!loaded) return null;
  if (loaded.deployment) {
    const deployment = deps.env?.deploymentVoice;
    if (
      !deployment ||
      !(await hasDeploymentVoiceConsent(deps.prisma, owner, deployment, {
        synthesize: false,
        transcribe: true,
      }))
    )
      return null;
  } else if (
    !(await hasCredentialVoiceConsent(deps.prisma, owner, loaded.cred.provider, loaded.apiKey))
  ) {
    return null;
  }
  const provider = await voiceProviderFor(deps, loaded.cred.provider);
  if (!provider.transcribe) return null;
  const { text } = await withSpeechCost(deps, owner, loaded, TRANSCRIBE, () =>
    withVoiceConnection(loaded.cred.provider, loaded.linked, () =>
      provider.transcribe!(
        {
          audio: input.audio,
          model: loaded.deployment
            ? deps.env?.deploymentVoice?.pricing.transcribe.model
            : undefined,
          mimeType: input.mimeType,
          apiKey: loaded.apiKey,
          signal: input.signal,
        },
        voiceContext(owner, input.signal),
      ),
    ),
  );
  return text;
}
