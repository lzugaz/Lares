import { t } from "@lingui/core/macro";
import { dictation, usesServerDictation } from "../../lib/calls/dictation";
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
          transcribe: voice.transcribe,
          near: true,
          partials: voice.captions,
          complete: isWholeScreenRequest,
          ...options,
        }),
      subscribe: (listener) => dictation.subscribe(listener),
      stop: () => dictation.stop(),
    },
    voice: {
      ready: voice.ready,
      speaking: () => speaker.isSpeaking(),
      say: (text) => void speaker.queue(text),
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
