import { speechLocaleTag } from "@lares/core";
import { getActiveUiLocale } from "../locale/i18n.js";

/** The computer's own voices that speak without sending the text anywhere. */
function localVoices(): SpeechSynthesisVoice[] {
  if (typeof speechSynthesis === "undefined") return [];
  return speechSynthesis.getVoices().filter((voice) => voice.localService);
}

/** Whether this computer can say something itself. The first ask also starts loading its voices. */
export function deviceVoiceReady(): boolean {
  return localVoices().length > 0;
}

/** Says `text` in the computer's own voice until it ends or `signal` aborts. */
export function sayWithDevice(text: string, rate: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return resolve();
    const voices = localVoices();
    const language = speechLocaleTag(getActiveUiLocale())?.split("-")[0]?.toLowerCase() ?? "en";
    const spoken = voices.filter((voice) => voice.lang.toLowerCase().startsWith(language));
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = spoken.find((voice) => voice.default) ?? spoken[0] ?? voices[0] ?? null;
    if (utterance.voice) utterance.lang = utterance.voice.lang;
    utterance.rate = rate;
    const stop = () => {
      speechSynthesis.cancel();
      resolve();
    };
    signal.addEventListener("abort", stop, { once: true });
    const finish = (settle: () => void) => () => {
      signal.removeEventListener("abort", stop);
      settle();
    };
    utterance.onend = finish(resolve);
    utterance.onerror = finish(() => reject(new Error("The computer's voice failed.")));
    speechSynthesis.speak(utterance);
  });
}
