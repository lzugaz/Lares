import { ensureAiDataConsent } from "@lares/core";
import { setAudioModeAsync, setIsAudioActiveAsync } from "expo-audio";
import { Platform } from "react-native";
import type { ApiRequestContext } from "../api/api";
import { aiConsentCoalesceKey, allowPromptedAiConsent, rpc } from "../api/api";
import { promptAiConsent } from "../settings/ai-consent";

const PLAYBACK_AUDIO = {
  playsInSilentMode: true,
  interruptionMode: "mixWithOthers",
  shouldPlayInBackground: false,
} as const;

const DICTATION_AUDIO = { playsInSilentMode: true, allowsRecording: true } as const;

let audioDisabled = false;
let dictating = false;
let audioModeChange: Promise<void> = Promise.resolve();

function changeAudioMode(change: () => Promise<void>): Promise<void> {
  const next = audioModeChange.then(change);
  audioModeChange = next.catch(() => undefined);
  return next;
}

async function activateAudio(): Promise<void> {
  if (!audioDisabled) return;
  await setIsAudioActiveAsync(true);
  audioDisabled = false;
}

export function activateVoiceAudio(): Promise<void> {
  return changeAudioMode(activateAudio);
}

export function setDictationAudio(active: boolean): Promise<void> {
  dictating = active;
  return changeAudioMode(async () => {
    if (dictating !== active) return;
    if (active) {
      await activateAudio();
      await setAudioModeAsync(DICTATION_AUDIO);
      return;
    }
    await setAudioModeAsync({ ...PLAYBACK_AUDIO, allowsRecording: false });
    if (Platform.OS !== "ios") return;
    // Releasing hands the speaker back to other apps; it also disables new players until
    // explicitly enabled again.
    audioDisabled = true;
    await setIsAudioActiveAsync(false);
  });
}

/** Asks before audio reaches a voice recipient the user has not allowed yet; throws AiConsentBlocked on a refusal. */
export async function ensureVoiceConsent(requestContext: ApiRequestContext): Promise<void> {
  await ensureAiDataConsent({
    uses: ["voice"],
    status: () => rpc("aiConsent/status", { uses: ["voice"] }, { requestContext }),
    prompt: promptAiConsent,
    allow: (input) => allowPromptedAiConsent(input, requestContext),
    coalesceKey: aiConsentCoalesceKey(requestContext),
  });
}
