import { SCREEN_SHARE_MAX_FRAME_BYTES } from "@lares/contracts";
import { t } from "@lingui/core/macro";
import { dictation, usesServerDictation } from "../../lib/calls/dictation";
import { speaker } from "../../lib/calls/tts";
import type { desktopBridge } from "../../lib/platform/desktop";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import type { LiveDeps } from "./live-engine";

export type LiveBridge = NonNullable<NonNullable<ReturnType<typeof desktopBridge>>["live"]>;

/** A Live session wired to this app's server, voice and desktop bridge. */
export function liveDeps(
  live: LiveBridge,
  bot: { id: string; name: string },
  voice: { ready: boolean; transcribe: boolean },
): LiveDeps {
  const botId = bot.id;
  return {
    botId,
    stopWords: ["stop", t`Stop`.toLowerCase()],
    async begin() {
      const begun = await live.begin(bot.name);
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
    share: {
      start: () => rpc.threads.shareScreen({ botId, state: "start" }),
      async frame(data) {
        // Base64 is four characters for every three bytes.
        if (data.length * 0.75 > SCREEN_SHARE_MAX_FRAME_BYTES) return;
        await rpc.threads.shareScreen({ botId, state: "frame", frame: data });
      },
      stop: () => rpc.threads.shareScreen({ botId, state: "stop" }),
    },
    session: {
      start: (deviceId) => rpc.live.start({ botId, deviceId }),
      renew: (sessionId, spoke) => rpc.live.renew({ sessionId, spoke }),
      end: (sessionId) => rpc.live.end({ sessionId }),
    },
    thread: {
      send: (text, clientNonce) => rpc.threads.send({ botId, text, clientNonce }),
      followUp: (text, clientNonce) => rpc.threads.followUp({ botId, text, clientNonce }),
      stop: () => rpc.threads.stop({ botId }),
      answer: ({ runId, messageId }, answer) =>
        rpc.threads.answer({ botId, runId, messageId, answer }),
    },
    ears: {
      interim: !usesServerDictation(voice.transcribe),
      listen: (options) =>
        void dictation.listen({ mode: "endpoint", transcribe: voice.transcribe, ...options }),
      subscribe: (listener) => dictation.subscribe(listener),
      stop: () => dictation.stop(),
    },
    voice: {
      ready: voice.ready,
      speaking: () => speaker.isSpeaking(),
      say: (text) => void speaker.queue(text, { botId }),
      stop: () => speaker.stop(),
    },
    desktop: {
      working: (active) => void live.working(active),
      release: () => void live.release(),
      close: () => void live.close(),
      onFrame: (listener) => live.onFrame(listener),
      onControl: (listener) => live.onControl(listener),
    },
    errorText: (error) => errorText(error, t`Something went wrong`),
  };
}
