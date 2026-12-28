import { CALL_DUPLEX_GUARD_MS } from "@lares/core";
import { t } from "@lingui/core/macro";
import { dictation, usesServerDictation } from "../../lib/calls/dictation";
import { sendWords } from "../../lib/calls/dictation-messages";
import { speaker } from "../../lib/calls/tts";
import type { desktopBridge } from "../../lib/platform/desktop";
import { screenHelperApi } from "../screen-helper/screen-helper-api";
import type { ScreenHelperSession } from "../screen-helper/screen-helper-session";
import { isWholeScreenRequest } from "../screen-helper/screen-helper-session";
import type { LiveDeps } from "./live-engine";

export type LiveBridge = NonNullable<NonNullable<ReturnType<typeof desktopBridge>>["live"]>;

/** A Live session wired to this app's voice and desktop bridge. */
export function liveDeps(
  live: LiveBridge,
  helper: ScreenHelperSession,
  voice: { ready: boolean; transcribe: boolean; captions: boolean },
): LiveDeps {
  // One call to the voice code: the microphone stays open between turns, and the computer's own
  // voice steps in when the connected one is slow.
  const callId = `live-${crypto.randomUUID()}`;
  const words = {
    onIt: t`On it.`,
    oneMoment: t`One moment.`,
    done: t`Done.`,
    sent: t`Sent.`,
    approval: t`This one needs your approval.`,
    failed: t`I couldn't do that.`,
  };
  if (voice.ready) speaker.prepareLines(Object.values(words), callId);
  return {
    helper,
    stopWords: ["stop", t`Stop`.toLowerCase()],
    async begin() {
      const begun = await live.begin("Lares");
      if (!begun || begun.problem === "unavailable") {
        return { problem: t`Live could not start on this computer.` };
      }
      if (begun.problem === "declined") return "declined";
      if (begun.problem === "permissions") {
        return {
          problem: t`Allow Accessibility and Screen Recording for Lares in System Settings, then start again.`,
        };
      }
      return { deviceId: begun.deviceId };
    },
    ears: {
      interim: !usesServerDictation(voice.transcribe),
      listen: (options) =>
        void dictation.listen({
          mode: "endpoint",
          callId,
          transcribe: voice.transcribe,
          near: true,
          partials: voice.captions,
          complete: isWholeScreenRequest,
          sendWords: sendWords(),
          ...options,
        }),
      subscribe: (listener) => dictation.subscribe(listener),
      playbackStarted: (onVoice) => dictation.playbackStarted(onVoice),
      playbackEnded: () => dictation.playbackEnded(),
      stop: () => dictation.release(),
    },
    voice: {
      ready: voice.ready,
      speaking: () => speaker.isSpeaking(),
      say: (text) => void speaker.queue(text, { callId }),
      words,
      subscribe(listener) {
        let playing = false;
        let tail: ReturnType<typeof setTimeout> | undefined;
        const off = speaker.subscribe((speech) => {
          // Echo cancellation does not know the computer's own voice, so only its words tell
          // it from the person's.
          const now = speech.status === "speaking" && !speech.device;
          if (now === playing) return;
          playing = now;
          clearTimeout(tail);
          if (now) listener(true);
          // The end of the reply reaches the microphone a moment after it was played.
          else tail = setTimeout(() => listener(false), CALL_DUPLEX_GUARD_MS);
        });
        return () => {
          clearTimeout(tail);
          off();
        };
      },
      stop: () => speaker.stop(),
    },
    desktop: {
      working: (active) => void live.working(active),
      release: () => void live.release(),
      close: () => void live.close(),
      onControl: (listener) => live.onControl(listener),
    },
    errorText: screenHelperApi.errorText,
  };
}
