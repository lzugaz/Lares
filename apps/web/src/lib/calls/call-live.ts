/** What a call does while a live speech service carries it, in place of the normal voice. */
import type { ThreadMessage, ThreadSnapshot } from "@lares/contracts";
import type { CallExchange } from "@lares/core";
import {
  callTranscript,
  groupVoiceChats,
  isApprovalAskBlock,
  isRunWorking,
  pendingCallSecretAsk,
} from "@lares/core";
import { t } from "@lingui/core/macro";
import { reportClientError } from "../platform/monitoring";
import { rpc, selectedSpaceId } from "../query/rpc.js";
import { errorText } from "../query/user-error";
import type { CallState } from "./call-state.js";
import type { LiveCallLink } from "./live-call.js";
import { openLiveCall } from "./live-call.js";
import { ensureVoiceConsent } from "./voice-consent.js";

/** Time to hear a live goodbye before the line closes. */
const FAREWELL_MS = 7_000;

/** What the live voice needs from the call it carries. */
interface LiveVoiceHost {
  state: () => CallState | null;
  set: (patch: Partial<CallState>) => void;
  thread: () => ThreadSnapshot | null;
  /** The bot already hung up, so a closing line is expected. */
  botEnded: () => boolean;
  hangUp: () => void;
  /** Holds the hang-up of `callId` until `request` settles. */
  track: (callId: string, request: Promise<unknown>) => void;
}

export function createLiveVoice(host: LiveVoiceHost) {
  let link: LiveCallLink | null = null;
  let linkCallId = "";
  let farewellTimer: ReturnType<typeof setTimeout> | null = null;

  const runWorking = () => isRunWorking(host.thread()?.run?.status);

  /** The open card that waits for the person, which no spoken word can answer. */
  const screenAskCaption = (): string => {
    const thread = host.thread();
    const run = thread?.run;
    if (pendingCallSecretAsk(thread)) return t`Hang up, then enter the code on screen.`;
    if (run?.status !== "waiting_input" && run?.status !== "waiting_takeover") return "";
    const approval = thread?.messages.some(
      (message) =>
        message.runId === run.id &&
        message.blocks.some(
          (block) =>
            block.kind === "ask" && block.status !== "answered" && isApprovalAskBlock(block),
        ),
    );
    return approval ? t`Approve or deny it on screen.` : t`Answer it on screen.`;
  };

  /** What the call shows while the bot is not talking. */
  const quietPhase = () => (runWorking() && !screenAskCaption() ? "thinking" : "listening");

  /** A code is typed, never heard: the microphone stays shut while one is asked for. */
  const mute = (muted: boolean) => link?.setMuted(muted || pendingCallSecretAsk(host.thread()));

  /** The transcript is the call's own messages: the server writes them. */
  const react = () => {
    const state = host.state();
    if (!state || state.phase === "ringing" || state.live !== "on") return;
    mute(state.muted);
    host.set({
      exchanges: transcript(host.thread()?.messages ?? [], state.callId),
      caption: screenAskCaption(),
      phase: state.phase === "speaking" ? "speaking" : quietPhase(),
    });
  };

  const close = () => {
    const open = link;
    if (!open) return;
    link = null;
    host.track(linkCallId, open.close());
  };

  /** The card stays, says what happened and offers the normal voice; nothing switches by itself. */
  const fail = (caption: string) => {
    const state = host.state();
    if (!state) return;
    close();
    host.set({
      live: "failed",
      phase: "listening",
      caption,
      connectedAt: state.connectedAt ?? Date.now(),
    });
  };

  const connect = async (options: { channel: string; signal: AbortSignal; opening: string }) => {
    const { signal, opening, channel } = options;
    const started = host.state();
    if (!started) return;
    const { botId, callId } = started;
    const current = () => !signal.aborted && host.state()?.callId === callId;
    try {
      await ensureVoiceConsent(selectedSpaceId(), undefined, signal, { liveCall: true });
      if (!current()) return;
      const opened = openLiveCall({
        channel,
        start: (offer) =>
          rpc.voice.startLiveCall({ botId, callId, offer, ...(opening ? { opening } : {}) }),
        // Kept alive so the call is still ended when the page is closing.
        end: (ref) => rpc.voice.endLiveCall({ botId, ref }, { context: { keepalive: true } }),
        onSpeaking: (speaking) => {
          if (current()) host.set({ phase: speaking ? "speaking" : quietPhase() });
        },
        onIdle: () => {
          if (current()) host.hangUp();
        },
        onDropped: () => {
          if (!current()) return;
          if (host.botEnded()) host.hangUp();
          else fail(t`Live voice disconnected.`);
        },
        isWorking: runWorking,
      });
      link = opened;
      linkCallId = callId;
      opened.setMuted(host.state()?.muted ?? false);
      await opened.ready;
      if (!current() || link !== opened) return;
      host.set({
        phase: host.state()?.phase === "speaking" ? "speaking" : "listening",
        connectedAt: Date.now(),
      });
      react();
    } catch (error) {
      if (!current()) return;
      reportClientError(error, "voice.turn");
      fail(errorText(error, t`Live voice couldn't connect.`));
    }
  };

  return {
    connect,
    mute,
    react,
    close,
    /** The live voice says the goodbye itself; the call ends once it has had time to. */
    farewell() {
      farewellTimer = setTimeout(host.hangUp, FAREWELL_MS);
    },
    reset() {
      close();
      if (farewellTimer) clearTimeout(farewellTimer);
      farewellTimer = null;
    },
  };
}

function transcript(messages: ThreadMessage[], callId: string): CallExchange[] {
  const call = groupVoiceChats(messages).find(
    (item) => item.kind === "voiceChat" && item.callId === callId,
  );
  if (call?.kind !== "voiceChat") return [];
  return callTranscript(call).flatMap((line) =>
    line.text ? [{ role: line.role === "user" ? "user" : "bot", text: line.text }] : [],
  );
}
