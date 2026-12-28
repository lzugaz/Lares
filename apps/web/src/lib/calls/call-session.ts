import type { GroupMember, ThreadMessage, ThreadSnapshot } from "@lares/contracts";
import type { GroupCallReply } from "@lares/core";
import {
  CALL_DUPLEX_GUARD_MS,
  CALL_ECHO_GUARD_MS,
  callChat,
  callClientNonce,
  callRunStatus,
  callTurn,
  createCallEnding,
  createCallReplySpeech,
  createCallSendTracker,
  createCallThreadGuard,
  createGroupReplyQueue,
  createInterimBargeIn,
  groupCallReplies,
  isActive,
  isApprovalAskBlock,
  isCallBargeIn,
  isChatMovedError,
  isFarewell,
  isRunWorking,
  isSecretAskBlock,
  newClientId,
  pendingCallSecretAsk,
  progressMessageId,
  sameCallChat,
  speechFromBlocks,
  spokenMemory,
  withBotSpeech,
} from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";
import { reportClientError } from "../platform/monitoring";
import { rpc } from "../query/rpc.js";
import { errorText } from "../query/user-error";
import "./call-cues.js";
import { watchCallThread } from "./call-feed.js";
import { createCallIdentity } from "./call-identity.js";
import { callAutoLanguage } from "./call-language-preference.js";
import { createLiveVoice } from "./call-live.js";
import { pickUp } from "./call-pickup.js";
import { replyHeldByTool, thenSay } from "./call-sentences.js";
import type { CallState, StartCall } from "./call-state.js";
import { replaceState, set, state } from "./call-store.js";
import { dictation, usesServerDictation } from "./dictation.js";
import { noteScreenShareEvent, stopScreenShare } from "./screen-share.js";
import { speaker } from "./tts.js";

export { SIGNED_IN_USER_KEY } from "./call-identity.js";
export { getSnapshot, subscribe, useCallConnectedAt, useCallSession } from "./call-store.js";
export type { CallState };

const session = createCallIdentity(() => endCallSignedOut());
/** Carries the call when a live speech service does. */
const live = createLiveVoice({
  state: () => state,
  set,
  thread: () => thread,
  botEnded: () => ending.current.kind === "bot_ended",
  hangUp: () => endCall(),
  track: (id, request) => {
    const release = callSends.track(id, request);
    void request.finally(release);
  },
});
let liveChannel = "";
/** Shared by every message this call sends, so the thread can group one call's exchange. */
let callId = "";
/** Cancels the ringing of a call that is hung up before it picks up. */
let pickup: AbortController | null = null;
/** The bot's opening is playing: nothing else is spoken and the mic waits for it. */
let openingPending = false;
/** Requests for this call that must persist before its server-side hang-up, and the hang-ups. */
const callSends = createCallSendTracker();
/** Bumped when the session ends: a hang-up still queued then would run signed out or as someone else. */
let sessionEpoch = 0;
let transcribe: boolean | undefined;
/** The transcriber costs nothing to repeat, so speech is transcribed while it is spoken. */
let partials = false;
/** The open microphone is listening over a reply, for the caller to cut in. */
let interrupting = false;
/** Microphone or transcription failures in a row; a turn that is heard starts over. */
let micFailures = 0;
let micRetry: ReturnType<typeof setTimeout> | null = null;
const MIC_RETRY_MS = 1_500;
const MIC_RETRIES = 3;
/** A tool that has run this long with nothing said gets a spoken "one moment". */
const ACKNOWLEDGE_AFTER_MS = 900;
let acknowledgeTimer: ReturnType<typeof setTimeout> | null = null;
/** The acknowledgement is being said; the reply follows it instead of cutting it off. */
let acknowledging = false;
/** Something of the latest turn's reply has been said, the acknowledgement included. */
let saidSinceTurn = false;
/** How the microphone that is open, or last was, transcribes. */
let autoLanguage = false;
/** The caller's latest choice, taken up the next time the microphone opens. */
let chosenAutoLanguage = false;
let thread: ThreadSnapshot | null = null;
type CallTurnReceipt =
  | Awaited<ReturnType<typeof rpc.threads.answer>>
  | Awaited<ReturnType<typeof rpc.threads.send>>;
/** The chat the call began in; a turn is refused once the bot moves this person to another. */
let callThread = createCallThreadGuard({ onFeedLost: () => undefined });
let feed: {
  controller: AbortController;
  load: () => Promise<ThreadSnapshot | null>;
} | null = null;
/** Every bot message already spoken this call: a streaming message updates many times. */
const spokenMessageIds = new Set<string>();
/** The reply's sentences already said while its run was still writing it. */
const replySpeech = createCallReplySpeech();
/** The run whose reply is being said as it is written; null once that reply is whole. */
let streamRunId: string | null = null;
let unsubSpeech: (() => void) | null = null;
let unsubDictation: (() => void) | null = null;
const ending = createCallEnding(() => endCall());
/** Pending echo guard: the microphone stays shut until it fires. */
let guardTimer: ReturnType<typeof setTimeout> | null = null;
/** A finished recording waiting for playback and its echo guard to end. */
let pendingTranscript: string | undefined;
/** Whether dictation is running, so playback can leave it open instead of restarting it. */
let micOpen = false;
/** The caller cut the reply off: there is no tail left to wait out before listening. */
let bargedIn = false;
/** A turn is in flight: its reply must be spoken even if the mic reopened meanwhile. */
let awaitingReply = false;
/** The run whose approval card the caller was sent to answer on screen. */
let approvalRunId: string | null = null;
let awaitedRunId: string | null = null;
const finishedRunIds = new Set<string>();
/** Counting down an interim phrase heard over the reply, before it counts as cutting in. */
const interim = createInterimBargeIn(() => {
  if (state?.phase === "speaking") cutReply();
});

/** The caller talked over the reply: cut the audio, and never resume that message. */
function cutReply(): void {
  // Set first, so the idle the speaker emits does not reopen the microphone.
  bargedIn = true;
  interrupting = false;
  acknowledging = false;
  if (guardTimer) clearTimeout(guardTimer);
  guardTimer = null;
  speaker.stop();
  spokenMemory.dropQueued();
  sealStream();
  dropGroupReplies();
  set({ phase: "listening", caption: "" });
}
/** A group call's replies to the caller's latest turn, said one bot at a time. */
const groupSpeech = createGroupReplyQueue(sayGroupReply);
/** The runs the latest turn woke in a group, and the ones the caller cut off. */
let groupRunIds = new Set<string>();
const droppedRunIds = new Set<string>();

callAutoLanguage.subscribe(() => {
  chosenAutoLanguage = callAutoLanguage.get();
  // A turn the old choice could not open (no transcription for it) opens with the new one.
  if (state?.phase === "listening" && !micOpen && chosenAutoLanguage !== autoLanguage) {
    void openMic();
    if (micOpen) set({ caption: "" });
  }
});

export function startCall(call: StartCall): void {
  if (session.isLeaving()) return;
  endCall();
  prepareCallAudio();
  callId = call.answered?.callId ?? newClientId();
  const startedCallId = callId;
  // The bot switched between shared and private chats: this call's chat is no longer the
  // person's, so nothing more is said into it.
  callThread = createCallThreadGuard({
    threadId: call.threadId,
    onFeedLost: () => {
      if (callId === startedCallId) endCall();
    },
  });
  transcribe = call.transcribe;
  partials = call.partials ?? false;
  interrupting = false;
  micFailures = 0;
  acknowledging = false;
  saidSinceTurn = false;
  const carried = call.group ? undefined : call.live;
  liveChannel = carried?.channel ?? "";
  autoLanguage = call.autoLanguage ?? callAutoLanguage.get();
  chosenAutoLanguage = autoLanguage;
  spokenMemory.clear();
  replySpeech.clear();
  streamRunId = null;
  interim.clear();
  micOpen = false;
  bargedIn = false;
  awaitingReply = false;
  approvalRunId = null;
  awaitedRunId = null;
  finishedRunIds.clear();
  dropGroupReplies();
  droppedRunIds.clear();
  replaceState({
    botId: call.botId,
    group: call.group,
    botName: call.botName,
    botColor: call.botColor ?? "",
    botAvatarSet: call.botAvatarSet,
    connectedAt: null,
    phase: "ringing",
    muted: false,
    minimized: false,
    transcriptOpen: false,
    caption: "",
    heard: "",
    exchanges: [],
    transcribing: false,
    callId,
    ...(carried ? { live: "on" as const, normalVoice: carried.normalVoice } : {}),
  });
  if (!carried) attachNormalVoice(call.botId);
  watchThread(callChat(call));
  const ringing = new AbortController();
  pickup = ringing;
  const ringingCallId = callId;
  const opening = call.answered?.opening.trim() ?? "";
  void pickUp(ringing.signal, { ring: !call.answered }).then(() => {
    if (ringing.signal.aborted || !state || callId !== ringingCallId) return;
    if (state.live) {
      void live.connect({ channel: liveChannel, signal: ringing.signal, opening });
      return;
    }
    pickup = null;
    if (!opening) {
      set({ phase: "listening", connectedAt: Date.now() });
      void listen();
      return;
    }
    // The bot opens the call; its speech ending hands the turn to the user.
    set({
      phase: "thinking",
      connectedAt: Date.now(),
      exchanges: [{ role: "bot", text: opening }],
    });
    spokenMemory.remember(opening);
    openingPending = true;
    void speaker.speak(opening, { botId: call.botId, callId }).catch(() => {
      if (callId !== ringingCallId) return;
      openingPending = false;
      void listen();
    });
  });
}

/** Listens and speaks with the normal voice: transcribed turns, spoken replies. */
function attachNormalVoice(botId: string) {
  // Loads the speech models while the call rings, so the first turn does not wait for them.
  void bestEffort("warm the local speech models", rpc.voice.warm());
  unsubSpeech = speaker.subscribe((speech) => {
    if (!state || state.phase === "ringing") return;
    if (openingPending && speech.status === "idle") openingPending = false;
    if (speech.status === "speaking" || (autoLanguage && speech.status === "preparing")) {
      bargedIn = false;
      set({ phase: "speaking", caption: speech.caption ?? "" });
      // Kept while it plays, not only when queued: a long reply outlasts the echo window.
      if (speech.caption) spokenMemory.remember(speech.caption);
      if (
        micOpen &&
        (!interrupting || speech.device) &&
        (autoLanguage ? dictation.recordingOrStarting : dictation.recording)
      ) {
        dictation.stop("cancel");
        micOpen = false;
      }
      // Device recognition hears the words over a reply; a recorder only listens for a voice.
      // Neither can tell the computer's own voice from the caller's.
      if (!speech.device) void openMic();
    } else if (
      speech.status === "idle" &&
      state.phase !== "listening" &&
      !bargedIn &&
      // Between two bots' replies the speaker is idle for a moment; the turn is not over.
      !groupSpeech.busy
    ) {
      set({ caption: "" });
      if (acknowledging) {
        acknowledging = false;
        if (awaitingReply) {
          set({ phase: "thinking" });
          return;
        }
      }
      // Everything written so far was said, but the run is still writing: wait for the rest
      // with the microphone as it was while speaking.
      if (replyStillWritten()) set({ phase: "thinking" });
      else guardThenListen();
    }
    if (speech.error) set({ caption: speech.error });
  });
  unsubDictation = dictation.subscribe((heard) => {
    if (!state) return;
    if (state.phase === "speaking" && dictation.recording && !interrupting) {
      dictation.stop("cancel");
      micOpen = false;
      return;
    }
    set({ transcribing: heard.status === "transcribing" });
    if (heard.status === "listening") {
      set({ heard: pendingCallSecretAsk(thread) ? "" : heard.transcript });
      watchInterim(heard.transcript);
    } else interim.clear();
    if (heard.error) {
      if (heard.status === "idle") micOpen = false;
      set({ caption: heard.error });
      if (heard.retryable) micFailed();
    }
  });
}

/** Carries on the same call with the normal voice after a live one failed. */
export function switchToNormalVoice(): void {
  if (state?.live !== "failed") return;
  prepareCallAudio();
  // What the live voice already said or showed is never read out again.
  for (const message of thread?.messages ?? []) {
    if (message.role === "bot") spokenMessageIds.add(message.id);
  }
  set({ live: undefined, phase: "listening", caption: "" });
  attachNormalVoice(state.botId);
  void listen();
}

export function prepareCallAudio(): void {
  speaker.unlock();
}

export function endCall(): void {
  // A caller hang-up closes the call server-side, which files the marker and the wrap-up
  // run. The bot's own end_call already did that, so only tell the server when it did not.
  // A group has no one bot to file the hang-up with, so its call just ends on this device.
  live.close();
  if (state && !state.group && ending.current.kind !== "bot_ended") {
    const { botId, connectedAt } = state;
    const closingCallId = callId;
    const epoch = sessionEpoch;
    const durationSeconds =
      connectedAt === null ? undefined : Math.max(0, Math.round((Date.now() - connectedAt) / 1000));
    const closeServerCall = async () => {
      if (epoch !== sessionEpoch) return;
      await rpc.threads.endCall({
        botId,
        callId: closingCallId,
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
      });
    };
    void callSends.closeAfterSends(closingCallId, closeServerCall);
  }
  dropCall();
}

/** Stops the call on this device only. */
function dropCall(): void {
  live.reset();
  stopScreenShare();
  pickup?.abort();
  pickup = null;
  openingPending = false;
  feed?.controller.abort();
  feed = null;
  ending.reset();
  if (guardTimer) clearTimeout(guardTimer);
  guardTimer = null;
  pendingTranscript = undefined;
  interim.clear();
  micOpen = false;
  interrupting = false;
  if (micRetry) clearTimeout(micRetry);
  micRetry = null;
  clearAcknowledgement();
  acknowledging = false;
  bargedIn = false;
  awaitingReply = false;
  approvalRunId = null;
  awaitedRunId = null;
  finishedRunIds.clear();
  dropGroupReplies();
  droppedRunIds.clear();
  unsubSpeech?.();
  unsubDictation?.();
  unsubSpeech = null;
  unsubDictation = null;
  dictation.stop("cancel");
  dictation.release();
  speaker.stop();
  thread = null;
  spokenMessageIds.clear();
  spokenMemory.clear();
  replySpeech.clear();
  streamRunId = null;
  if (state) replaceState(null);
}

/** Set once the session changed under this page; a pending sign-out then reloads instead. */
export const isLeavingSession = session.isLeaving;
export const sessionChangedUnderPage = session.changedUnderPage;
export const syncCallIdentity = session.sync;
export const forgetSignedInUser = session.forget;

/** The session is already gone: end the call without a hang-up the old user can no longer send. */
function endCallSignedOut(): void {
  sessionEpoch += 1;
  dropCall();
}

/**
 * Hangs up while the session still exists, waiting at most `CALL_HANG_UP_WAIT_MS` for pending
 * sends and hang-ups. Hang-ups still queued after that are dropped: by the time they run, the
 * cookie they send may belong to no one or to another user. The page is left right after.
 */
export async function endCallBeforeSignOut(): Promise<void> {
  session.leave();
  endCall();
  await callSends.closesSettled();
  sessionEpoch += 1;
}

export function toggleMute(): void {
  if (!state) return;
  const muted = !state.muted;
  set({ muted });
  if (state.live) {
    live.mute(muted);
    return;
  }
  if (muted) {
    pendingTranscript = undefined;
    dictation.stop("cancel");
    micOpen = false;
    set({ heard: "" });
    return;
  }
  if (state.phase === "listening") void listen();
  else if (state.phase === "speaking") void openMic();
}

export function toggleTranscript(): void {
  if (!state) return;
  set({ transcriptOpen: !state.transcriptOpen });
}

export function setCallMinimized(minimized: boolean): void {
  if (!state) return;
  set({ minimized });
}

function watchThread(chat: ReturnType<typeof callChat>) {
  const feedCallId = callId;
  const controller = new AbortController();
  const load = watchCallThread({
    chat,
    signal: controller.signal,
    isCurrent: () =>
      feed?.controller === controller &&
      callId === feedCallId &&
      state !== null &&
      sameCallChat(chat, callChat(state)),
    current: () => thread,
    commit,
    onRunFinished: (runId) => finishedRunIds.add(runId),
    onUnauthorized: endCallSignedOut,
    onEvent: (event) => {
      noteScreenShareEvent(event);
      // The bot hung up: speak the farewell it wrote and stop there — the rest of its
      // work lands in the thread as chat, which the caller is no longer listening to.
      if (event.type !== "thread.call.ended" || event.payload.callId !== callId) return;
      if (ending.current.kind === "bot_ended") return;
      ending.botEnded();
      if (state?.live) live.farewell();
      else speakFarewell(event.payload);
    },
  });
  feed = { controller, load: load.load };
  load.start();
}

/** The bot's own goodbye: the last thing this call says before the speaker goes idle. */
function speakFarewell(payload: Record<string, unknown>) {
  if (!state) return;
  const farewell = typeof payload.farewell === "string" ? payload.farewell.trim() : "";
  const messageId = typeof payload.messageId === "string" ? payload.messageId : undefined;
  if (messageId) spokenMessageIds.add(messageId);
  // A reply still being said, as it is written or after it landed, ends before the goodbye.
  const afterReply = streamRunId !== null || speaker.isSpeaking();
  sealStream();
  // Nothing to say: hang up instead of waiting out the fallback.
  if (!farewell) {
    endCall();
    return;
  }
  awaitingReply = false;
  set({ exchanges: [...state.exchanges, { role: "bot", text: farewell }], heard: "" });
  spokenMemory.remember(farewell);
  const options = { botId: state.botId, messageId, callId };
  void (afterReply ? speaker.queue(farewell, options) : speaker.speak(farewell, options));
}

function commit(next: ThreadSnapshot | null) {
  if (!next) return null;
  callThread.recordThreadId(next.threadId);
  const nextRuns = [...(next.activeRuns ?? []), ...(next.run ? [next.run] : [])];
  for (const run of [...(thread?.activeRuns ?? []), ...(thread?.run ? [thread.run] : [])]) {
    if (
      isActive(run.status) &&
      !nextRuns.some((nextRun) => nextRun.id === run.id && isActive(nextRun.status))
    ) {
      finishedRunIds.add(run.id);
    }
  }
  for (const run of nextRuns) {
    if (isActive(run.status)) finishedRunIds.delete(run.id);
    else finishedRunIds.add(run.id);
  }
  thread = next;
  reactToThread();
  return next;
}

/** The tail of playback reaches the microphone after the audio element ends. */
function guardThenListen() {
  // A recorder already listening over the reply stays open: once the speaker's tail has
  // passed it takes the next turn, with nothing to reopen.
  if (micOpen && interrupting) {
    if (guardTimer) clearTimeout(guardTimer);
    guardTimer = setTimeout(() => {
      guardTimer = null;
      interrupting = false;
      dictation.playbackEnded();
      void listen();
    }, CALL_DUPLEX_GUARD_MS);
    return;
  }
  // What the recognizer heard of the reply itself must not open the next turn.
  if (micOpen && state?.heard && spokenMemory.isEcho(state.heard)) {
    dictation.stop("cancel");
    micOpen = false;
  }
  // Device recognition can run through playback. Automatic transcription may still be
  // flushing a closed recorder, so micOpen does not let it skip the quiet gap.
  if (micOpen && !autoLanguage) {
    void listen();
    return;
  }
  if (guardTimer) clearTimeout(guardTimer);
  guardTimer = setTimeout(() => {
    guardTimer = null;
    void listen();
  }, CALL_ECHO_GUARD_MS);
}

async function listen() {
  if (!state) return;
  // A reply still preparing or playing owns the audio session, including the farewell.
  if (speaker.isSpeaking()) return;
  // The caller said goodbye: every path back to listening hangs up instead.
  if (ending.hangsUpAfterReply()) {
    endCall();
    return;
  }
  // A guard is already counting down the quiet gap; it calls back here when it ends.
  if (guardTimer || (autoLanguage && replyStillWritten())) return;
  const final = pendingTranscript;
  pendingTranscript = undefined;
  set({ phase: "listening", heard: "" });
  speaker.stop();
  if (state.muted || pendingCallSecretAsk(thread)) {
    dictation.stop("cancel");
    micOpen = false;
    return;
  }
  if (final !== undefined) {
    // A recording opened over the reply holds nothing for this turn.
    if (micOpen && autoLanguage) {
      dictation.stop("cancel");
      micOpen = false;
    }
    await handleTranscript(final);
    return;
  }
  await openMic();
}

/** Starts dictation unless it is already running, muted, or waiting on a typed secret. */
async function openMic() {
  if (!state || micOpen || state.muted || pendingCallSecretAsk(thread)) return;
  // A choice made mid-call applies from the next turn: a recording under way keeps its mode.
  autoLanguage = chosenAutoLanguage;
  const records = autoLanguage || usesServerDictation(transcribe);
  interrupting = records && (state.phase === "speaking" || replyStillWritten());
  micOpen = true;
  try {
    await dictation.listen({
      mode: "endpoint",
      callId,
      transcribe,
      ...(autoLanguage ? { autoLanguage } : {}),
      ...(partials && records ? { partials } : {}),
      ...(interrupting ? { onVoice: cutReply } : {}),
      onFinal: (text) => void handleTranscript(text),
    });
  } catch (error) {
    reportClientError(error, "voice.microphone");
    set({ caption: errorText(error, t`Microphone failed`) });
    micFailed();
  }
}

/**
 * A turn that could not be heard leaves the microphone shut: open it again shortly, so the
 * call never sits on "listening" with nothing listening. It gives up after a few in a row.
 */
function micFailed(): void {
  micOpen = false;
  interrupting = false;
  micFailures += 1;
  if (micRetry || micFailures > MIC_RETRIES) return;
  micRetry = setTimeout(() => {
    micRetry = null;
    if (state?.phase === "listening") void openMic();
  }, MIC_RETRY_MS);
}

async function handleTranscript(text: string) {
  if (!state) return;
  // Dictation stopped itself to deliver this final.
  micOpen = false;
  interrupting = false;
  if (text.trim()) micFailures = 0;
  if (!text.trim()) {
    // Between sentences of a reply still being written the turn stays the bot's.
    if (replyStillWritten()) void openMic();
    else void listen();
    return;
  }
  // A completed automatic transcript belongs to the next turn, not the reply being read.
  if (autoLanguage && (state.phase === "speaking" || guardTimer || replyStillWritten())) {
    pendingTranscript = text;
    return;
  }
  if (state.phase === "speaking" || replyStillWritten()) {
    if (!isCallBargeIn(text)) {
      set({ heard: "" });
      void openMic();
      return;
    }
    cutReply();
    set({ phase: "thinking" });
  }
  dictation.stop("submit");
  // The microphone caught the reply, not the caller: drop it and keep listening.
  if (spokenMemory.isEcho(text)) {
    set({ heard: "" });
    void listen();
    return;
  }
  // The caller's turn: a reply said as it was written ended with it.
  streamRunId = null;
  const decided = callTurn(thread, text);
  // A group has no one bot to answer or steer: a spoken turn is a new message to the group.
  const turn =
    state.group && (decided.kind === "answer" || decided.kind === "follow_up")
      ? ({ kind: "send" } as const)
      : decided;
  if (turn.kind === "enter_code") {
    set({ heard: "", caption: t`Hang up, then enter the code on screen.` });
    return;
  }
  const { botId, exchanges } = state;
  const chat = callChat(state);
  // Captured now: a call started while this is in flight must not re-attach the new feed
  // or commit this turn onto it. The same bot can be called again, so the bot id is not enough.
  const callFeed = feed;
  const turnCallId = callId;
  const closing = isFarewell(text);
  // An approval is only answered on screen, next to its details; a spoken reply would be refused.
  if (turn.kind === "approve_on_screen") {
    // The caption covers a card the call never read; once tapped, it must not pass for the reply.
    spokenMessageIds.add(turn.messageId);
    approvalRunId = turn.runId;
    awaitingReply = true;
    if (closing) ending.callerSaidGoodbye(false);
    set({ heard: "", caption: t`Approve or deny it on screen.` });
    void listen();
    return;
  }
  approvalRunId = null;
  awaitedRunId = turn.kind === "answer" ? turn.runId : null;
  awaitingReply = true;
  clearAcknowledgement();
  saidSinceTurn = false;
  set({
    heard: text,
    phase: "thinking",
    caption: "",
    exchanges: [...exchanges, { role: "user", text }],
  });
  if (closing) ending.callerSaidGoodbye(true);
  let releasePendingSend: () => void = () => undefined;
  try {
    const clientNonce = callClientNonce(turnCallId);
    const sendRequest = callThread.run<CallTurnReceipt>((expectedThreadId) =>
      turn.kind === "answer"
        ? rpc.threads.answer({
            botId,
            runId: turn.runId,
            messageId: turn.messageId,
            answer: turn.answer,
            clientNonce,
            expectedThreadId,
          })
        : turn.kind === "follow_up"
          ? rpc.threads.followUp({ botId, text, clientNonce, expectedThreadId })
          : rpc.threads.send({ ...chat, clientNonce, text, expectedThreadId }),
    );
    releasePendingSend = callSends.track(turnCallId, sendRequest);
    const receipt = await sendRequest;
    if (!state || !sameCallChat(chat, callChat(state)) || callId !== turnCallId) return;
    if ("runId" in receipt) {
      awaitedRunId = receipt.runId;
      if (state.group) groupRunIds = new Set(receipt.runIds ?? [receipt.runId]);
    }
  } catch (error) {
    // The call guard already ended a call whose chat moved.
    if (
      !state ||
      !sameCallChat(chat, callChat(state)) ||
      callId !== turnCallId ||
      isChatMovedError(error)
    )
      return;
    awaitingReply = false;
    set({ caption: errorText(error, t`Could not send that`) });
    void listen();
    return;
  } finally {
    releasePendingSend();
  }
  if (!state || !sameCallChat(chat, callChat(state)) || callId !== turnCallId) return;
  try {
    await callFeed?.load();
  } catch (error) {
    if (!state || !sameCallChat(chat, callChat(state)) || callId !== turnCallId) return;
    awaitingReply = false;
    set({ caption: errorText(error, t`Could not send that`) });
    void listen();
  }
}

/**
 * Interim results are the only signal that arrives while the caller is still talking.
 * A qualifying phrase that stands for INTERIM_BARGE_IN_MS stops the audio at once; the
 * dictation session keeps running, so its silence window finishes the utterance and
 * handleTranscript sends it as the next turn.
 */
function watchInterim(text: string) {
  if (state?.phase !== "speaking") return;
  interim.hear(text);
}

/**
 * Speak the bot's reply to the caller's latest turn. A call never speaks tool activity: the
 * card's phase indicator is the only feedback, so nothing talks over the caller.
 */
function reactToThread() {
  if (state?.live) {
    live.react();
    return;
  }
  // Nothing is spoken before the call picks up, or over the bot's opening.
  if (!state || state.phase === "ringing" || openingPending) return;
  // The bot already said goodbye: neither its marker nor the work it files after it is spoken.
  if (ending.current.kind === "bot_ended") return;
  if (pendingCallSecretAsk(thread)) {
    pendingTranscript = undefined;
    dictation.stop("cancel");
    micOpen = false;
    set({ heard: "" });
  }
  // A turn sent back to listening mid-flight must not drop the reply it is waiting for.
  if (state.phase === "listening" && !awaitingReply) return;
  if (state.group) {
    reactToGroupThread(state.group.members);
    return;
  }
  const { botId } = state;
  const messages = thread?.messages ?? [];
  // Only what the bot wrote after the caller's latest turn answers it. A run that stopped on a
  // card keeps its live progress message after the card; that is not a reply.
  const turnIndex = messages.findLastIndex((message) => message.role === "user");
  const replyRunId = approvalRunId ?? awaitedRunId;
  speakAsWritten(replyRunId, messages);
  acknowledgeSlowTool(replyRunId, messages);
  const lastBot = messages
    .slice(turnIndex + 1)
    .findLast(
      (message) =>
        message.role === "bot" &&
        !(message.id.startsWith("progress:") && replyFinished(message)) &&
        (!replyRunId || message.runId === replyRunId),
    );
  if (lastBot && !spokenMessageIds.has(lastBot.id) && replyFinished(lastBot)) {
    const text = speechFromBlocks(lastBot.blocks);
    const ask = lastBot.blocks.find((block) => block.kind === "ask" && block.status !== "answered");
    const secretAsk = ask && isSecretAskBlock(ask);
    const approvalAsk = ask && isApprovalAskBlock(ask);
    if (text) {
      // Never spoken again, interrupted or not.
      spokenMessageIds.add(lastBot.id);
      // An approval is answered on screen, which sends no turn: keep waiting for the reply
      // its run writes next.
      approvalRunId = approvalAsk ? (lastBot.runId ?? null) : null;
      awaitingReply = approvalRunId !== null;
      // What was already said while the run wrote it is not said again.
      const streamed = Boolean(lastBot.runId && lastBot.runId === streamRunId);
      if (streamed) streamRunId = null;
      const rest = lastBot.runId ? replySpeech.finish(lastBot.runId, text, lastBot.id) : text;
      // What still plays of it is this message now, so tapping the message stops it.
      if (streamed) speaker.relabel(lastBot.id);
      set({
        heard: "",
        ...(rest ? { exchanges: withBotSpeech(state.exchanges, rest, streamed) } : {}),
      });
      spokenMemory.expect(text);
      const instruction = secretAsk
        ? t`Hang up first, then enter the code on screen.`
        : approvalAsk
          ? t`Approve or deny it on screen.`
          : ask
            ? t`Say yes or no, or answer in a sentence.`
            : "";
      const said = instruction ? (rest ? thenSay(rest, instruction) : instruction) : rest;
      clearAcknowledgement();
      saidSinceTurn = true;
      const follows = streamed || acknowledging;
      if (said) acknowledging = false;
      const options = { botId, messageId: lastBot.id, callId };
      // The rest follows the sentences still playing; with nothing left, the turn ends once
      // they have played.
      if (!said) {
        if (!speaker.isSpeaking()) guardThenListen();
      } else if (follows) {
        void speaker.queue(said, options);
        if (!streamed) speaker.relabel(lastBot.id);
      } else void speaker.speak(said, options);
      return;
    }
    if (!runActive(thread)) {
      spokenMessageIds.add(lastBot.id);
      awaitingReply = false;
      finishTurnWithoutReply();
    }
  }
  if (awaitingReply && replyRunId && finishedRunIds.has(replyRunId)) {
    awaitingReply = false;
    approvalRunId = null;
    awaitedRunId = null;
    set({ caption: errorText(thread?.run?.id === replyRunId ? thread.run.error : undefined) });
    finishTurnWithoutReply();
  }
}

/** One bot after another says its finished reply; the turn ends once every run is done and said. */
function reactToGroupThread(members: readonly GroupMember[]) {
  const replies = groupCallReplies(
    thread?.messages ?? [],
    members,
    { said: spokenMessageIds, droppedRunIds },
    replyFinished,
  );
  for (const reply of replies) {
    spokenMessageIds.add(reply.id);
    spokenMemory.expect(reply.text);
    groupSpeech.enqueue(reply, settleGroupTurn);
  }
  settleGroupTurn();
}

function settleGroupTurn() {
  if (!state || !awaitingReply || groupSpeech.busy || bargedIn) return;
  if ([...groupRunIds].some(runWorking)) {
    if (state.phase === "speaking") set({ phase: "thinking", caption: "" });
    return;
  }
  awaitingReply = false;
  groupRunIds = new Set();
  guardThenListen();
}

function sayGroupReply(reply: GroupCallReply) {
  if (!state) return Promise.resolve();
  const line = { role: "bot", name: reply.name, text: reply.text } as const;
  set({ exchanges: [...state.exchanges, line], heard: "" });
  return speaker.speak(reply.text, { botId: reply.botId, messageId: reply.id, callId });
}

/** The caller cut in: the replies still queued are never said, and later ones to that turn too. */
function dropGroupReplies() {
  groupSpeech.drop();
  for (const runId of groupRunIds) droppedRunIds.add(runId);
  groupRunIds = new Set();
}

function finishTurnWithoutReply() {
  if (!autoLanguage || streamRunId === null) {
    void listen();
    return;
  }
  streamRunId = null;
  if (!speaker.isSpeaking()) guardThenListen();
}

/**
 * Says each finished sentence of the reply while its run is still writing it, when the server
 * marks that text as the reply. Without the mark, the reply is said once it is whole.
 */
function speakAsWritten(runId: string | null, messages: readonly ThreadMessage[]) {
  if (!state || !runId || !awaitingReply || !runWorking(runId)) return;
  const sentences = replySpeech.take(messages, runId);
  if (!sentences) return;
  const continues = streamRunId === runId;
  streamRunId = runId;
  clearAcknowledgement();
  saidSinceTurn = true;
  const afterAcknowledgement = acknowledging;
  acknowledging = false;
  set({ exchanges: withBotSpeech(state.exchanges, sentences, continues), heard: "" });
  spokenMemory.expect(sentences);
  // Until the reply lands as a message, the live message on screen is what is being read.
  void speaker
    .queue(sentences, { botId: state.botId, messageId: progressMessageId({ runId }), callId })
    .then(() => {
      // A failed clip may have gone unheard: the finished reply is said whole instead.
      if (speaker.state.error) replySpeech.forget(runId);
    });
  if (afterAcknowledgement) speaker.relabel(progressMessageId({ runId }));
}

function clearAcknowledgement() {
  if (acknowledgeTimer) clearTimeout(acknowledgeTimer);
  acknowledgeTimer = null;
}

/**
 * A reply held up by a tool gets a short spoken acknowledgement, unless the bot has already
 * said something this turn, so the caller does not wait in silence.
 */
function acknowledgeSlowTool(runId: string | null, messages: readonly ThreadMessage[]) {
  if (!runId || !awaitingReply || saidSinceTurn || acknowledgeTimer || !runWorking(runId)) return;
  const busy = replyHeldByTool(messages.find((m) => m.id === progressMessageId({ runId })));
  if (!busy) return;
  const turnCallId = callId;
  acknowledgeTimer = setTimeout(() => {
    acknowledgeTimer = null;
    if (!state || callId !== turnCallId || saidSinceTurn || !awaitingReply) return;
    if (!runWorking(runId) || speaker.isSpeaking() || pendingCallSecretAsk(thread)) return;
    saidSinceTurn = true;
    acknowledging = true;
    const line = t`One moment.`;
    spokenMemory.remember(line);
    void speaker.speak(line, { botId: state.botId, callId });
  }, ACKNOWLEDGE_AFTER_MS);
}

/** The caller cut in: nothing more of the reply being written is said until it is whole. */
function sealStream() {
  if (streamRunId) replySpeech.seal(thread?.messages ?? [], streamRunId);
  streamRunId = null;
}

/** A reply is being said as it is written, and its run is still writing it. */
function replyStillWritten() {
  return streamRunId !== null && runWorking(streamRunId);
}

function runWorking(runId: string) {
  return !finishedRunIds.has(runId) && isRunWorking(callRunStatus(thread, runId));
}

/**
 * A reply is only whole once its own run stopped. Speaking a message the run is
 * still streaming clips it, and later updates of the same id never get a turn.
 */
function replyFinished(message: ThreadMessage) {
  const run = thread?.activeRuns?.find((run) => run.id === message.runId) ?? thread?.run;
  if (!run) return true;
  if (message.runId && message.runId !== run.id) return true;
  return !isRunWorking(run.status);
}

function runActive(snapshot: ThreadSnapshot | null) {
  return isRunWorking(snapshot?.run?.status);
}
