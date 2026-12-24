import type { DesktopLiveControl, ThreadMessage, ThreadSnapshot } from "@lares/contracts";
import {
  createCallReplySpeech,
  createSerialQueue,
  isApprovalAskBlock,
  isCallBargeIn,
  isInterimCallBargeIn,
  isRunWorking,
  LIVE_RENEW_MS,
  liveClientNonce,
  newClientId,
  speechFromBlocks,
  spokenMemory,
} from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { createLiveUtterance } from "./live-utterance";

/** Server transcription gives no words until the person stops, so it ends a turn sooner. */
const ENDPOINT_MS = { interim: 900, recorded: 700 };

interface LiveApproval {
  runId: string;
  messageId: string;
  text: string;
  detail: string;
}

export interface LiveSnapshot {
  phase: "starting" | "failed" | "listening" | "working" | "paused" | "ended";
  heard: string;
  /** The tool under way, as its wire name; the page words it. */
  tool: string | null;
  /** The bot's latest words, shown where no voice can say them. */
  reply: string;
  approval: LiveApproval | null;
  /** The run waits on something only the full app can answer. */
  waitingElsewhere: boolean;
  problem: string;
}

/** Everything Live reaches outside itself, so a session can be driven without a browser. */
export interface LiveDeps {
  botId: string;
  /** Words that end Live when they are all that was said. */
  stopWords: readonly string[];
  begin(): Promise<{ deviceId: string | null } | { problem: string } | "declined">;
  share: {
    start(): Promise<unknown>;
    frame(data: string): Promise<unknown>;
    stop(): Promise<unknown>;
  };
  session: {
    start(deviceId: string | null): Promise<{ sessionId: string }>;
    renew(sessionId: string, spoke: boolean): Promise<{ active: boolean }>;
    end(sessionId: string): Promise<unknown>;
  };
  thread: {
    send(text: string, clientNonce: string): Promise<{ runId?: string }>;
    followUp(text: string, clientNonce: string): Promise<unknown>;
    stop(): Promise<unknown>;
    answer(approval: LiveApproval, answer: "allow" | "deny"): Promise<unknown>;
  };
  ears: {
    listen(options: { endpointMs: number; onFinal: (text: string) => void }): void;
    /** `retryable`: that attempt was lost, not the microphone. */
    subscribe(
      listener: (state: { transcript: string; error?: string; retryable?: boolean }) => void,
    ): () => void;
    stop(): void;
    /** Words arrive while the person still speaks. */
    interim: boolean;
  };
  voice: {
    speaking(): boolean;
    say(text: string): void;
    stop(): void;
    ready: boolean;
  };
  desktop: {
    working(active: boolean): void;
    /** Ends capture and lets go of Esc, leaving the bar open. */
    release(): void;
    close(): void;
    onFrame(listener: (frame: string) => void): () => void;
    onControl(listener: (control: DesktopLiveControl) => void): () => void;
  };
  errorText(error: unknown): string;
}

const INITIAL: LiveSnapshot = {
  phase: "starting",
  heard: "",
  tool: null,
  reply: "",
  approval: null,
  waitingElsewhere: false,
  problem: "",
};

const plainWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

/**
 * One Live session in the floating bar: it listens, hands the bot what was said, says what the
 * bot writes, and keeps the server's grant alive for exactly as long as the bar runs.
 */
export function createLiveEngine(deps: LiveDeps) {
  let state = INITIAL;
  const watchers = new Set<() => void>();
  let sessionId: string | null = null;
  let ended = false;
  let spoke = false;
  /** A request made here may still have a run, working or paused under the person's takeover. */
  let inHand = false;
  let sending = 0;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let thread: ThreadSnapshot | null = null;
  const runIds = new Set<string>();
  const seenRuns = new Set<string>();
  const said = new Set<string>();
  const unsubscribe: (() => void)[] = [];
  const replies = createCallReplySpeech();
  const queue = createSerialQueue();
  let frame: string | null = null;
  let sendingFrame = false;

  function set(patch: Partial<LiveSnapshot>) {
    state = { ...state, ...patch };
    for (const watcher of watchers) watcher();
  }

  const fail = (error: unknown) => {
    if (!ended) set({ problem: deps.errorText(error) });
  };

  /** Lets go of everything the session holds, here and on the server. */
  async function teardown() {
    clearInterval(heartbeat);
    utterance.reset();
    for (const off of unsubscribe.splice(0)) off();
    deps.ears.stop();
    deps.voice.stop();
    const session = sessionId;
    sessionId = null;
    if (session) await bestEffort("end Live", deps.session.end(session));
    await bestEffort("stop sharing the screen", deps.share.stop());
  }

  /** A half-started session holds nothing; the bar stays to say why and to offer another try. */
  async function couldNotStart() {
    deps.desktop.release();
    await teardown();
    if (!ended) set({ phase: "failed" });
  }

  async function end() {
    if (ended) return;
    ended = true;
    set({ phase: "ended", approval: null });
    // Revoke before the window goes.
    await teardown();
    deps.desktop.close();
  }

  function setWorking(active: boolean, desktop = true) {
    inHand = active;
    if (desktop) deps.desktop.working(active);
    set({ phase: active ? "working" : "listening", ...(active ? {} : { tool: null }) });
  }

  function send(text: string, kind: "start" | "more") {
    if (ended || !sessionId) return;
    if (deps.stopWords.includes(plainWords(text))) return void end();
    // A waiting action is settled by a tap; speech never answers it, nor throws it away.
    if (state.approval) return;
    const session = sessionId;
    const busy = inHand;
    const interrupting = kind === "start" && busy;
    spoke = true;
    deps.voice.stop();
    set({ heard: text, reply: "", problem: "", waitingElsewhere: false });
    // The computer stays theirs until the run being replaced is gone.
    setWorking(true, !interrupting);
    sending += 1;
    void queue(async () => {
      let replacing = interrupting;
      try {
        if (replacing) {
          await deps.thread.stop();
          replacing = false;
          deps.desktop.working(true);
        }
        const nonce = liveClientNonce(session, newClientId());
        // The rest of a request joins the run working on it; once that ended it is its own.
        if (kind === "more" && busy) await deps.thread.followUp(text, nonce);
        else {
          const { runId } = await deps.thread.send(text, nonce);
          if (runId) runIds.add(runId);
        }
      } catch (error) {
        fail(error);
        // A run that could not be stopped is still the one in hand.
        if (!replacing) setWorking(false);
      } finally {
        sending -= 1;
      }
      react();
    });
  }

  const utterance = createLiveUtterance(send);

  function listen() {
    if (ended) return;
    deps.ears.listen({
      endpointMs: deps.ears.interim ? ENDPOINT_MS.interim : ENDPOINT_MS.recorded,
      onFinal: (text) => {
        // While the bot talks, only a real interruption is the person; the rest is echo.
        const echo = deps.voice.speaking() ? !isCallBargeIn(text) : spokenMemory.isEcho(text);
        if (text && !echo) utterance.final(text);
        else utterance.reset();
        listen();
      },
    });
  }

  function heard({
    transcript,
    error,
    retryable,
  }: {
    transcript: string;
    error?: string;
    retryable?: boolean;
  }) {
    if (error) {
      set({ problem: error });
      // Nothing else listens again after a lost attempt.
      if (retryable) listen();
      return;
    }
    if (!transcript || ended) return;
    if (deps.voice.speaking()) {
      if (!isInterimCallBargeIn(transcript)) return;
      deps.voice.stop();
    } else if (spokenMemory.isEcho(transcript)) return;
    set({ heard: transcript });
    utterance.interim(transcript);
  }

  function say(text: string) {
    if (!text) return;
    spokenMemory.remember(text);
    if (deps.voice.ready) deps.voice.say(text);
  }

  /** Reads the chat for what became of the requests made here. */
  function react() {
    const runId = [...runIds].at(-1);
    // Until a request has its run, the chat only tells of the one before it.
    if (ended || sending || !thread || !runId) return;
    const run = [thread.run, ...(thread.activeRuns ?? [])].find(
      (candidate) => candidate?.id === runId,
    );
    const messages: ThreadMessage[] = thread.messages.filter(
      (message) => message.role === "bot" && message.runId === runId,
    );
    // The chat drops a run once it ends, so one that is gone after it was here, or after it
    // wrote its reply, is finished.
    if (run) seenRuns.add(runId);
    const gone =
      seenRuns.has(runId) || messages.some((message) => !message.id.startsWith("progress:"));
    if (!run && !gone) return;
    const waiting = run?.status === "waiting_input";
    const working = isRunWorking(run?.status);
    const ask = messages
      .flatMap((message) => message.blocks.map((block) => ({ block, messageId: message.id })))
      .find(({ block }) => block.kind === "ask" && block.status !== "answered");
    const approval =
      waiting && ask?.block.kind === "ask" && isApprovalAskBlock(ask.block)
        ? {
            runId,
            messageId: ask.messageId,
            text: ask.block.text,
            detail: ask.block.detail ?? "",
          }
        : null;
    const last = messages.at(-1);
    const progress = last?.blocks.findLast((block) => block.kind === "progress");
    const tool = progress?.kind === "progress" ? (progress.pendingToolNames?.at(-1) ?? null) : null;
    if (working) say(replies.take(messages, runId));
    for (const message of messages) {
      if (said.has(message.id) || (working && message.id.startsWith("progress:"))) continue;
      said.add(message.id);
      const text = speechFromBlocks(message.blocks);
      if (!text) continue;
      say(replies.finish(runId, text, message.id));
      set({ reply: text });
    }
    // A tap on the bar moves the pointer, which must not read as taking over.
    if (approval && !state.approval) deps.desktop.working(false);
    set({
      approval,
      tool,
      waitingElsewhere: waiting && !approval,
    });
    if (run?.status === "failed" && run.error) set({ problem: run.error });
    if (working || waiting) return;
    if (state.phase === "working") setWorking(false);
    else inHand = false;
  }

  async function sendFrames() {
    if (sendingFrame) return;
    sendingFrame = true;
    // Only the newest picture matters: one that arrives mid-send replaces any older one.
    while (frame && !ended) {
      const next = frame;
      frame = null;
      await bestEffort("send the screen", deps.share.frame(next));
    }
    sendingFrame = false;
  }

  function control(next: DesktopLiveControl) {
    if (next === "stop") return void end();
    utterance.reset();
    set({ phase: "paused", tool: null });
  }

  async function renew() {
    if (!sessionId || ended) return;
    const talked = spoke;
    spoke = false;
    const result = await bestEffort("renew Live", deps.session.renew(sessionId, talked));
    if (result && !result.active) await end();
  }

  return {
    state: () => state,
    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    /** Starts the session, or tries again after one that failed to start. */
    async start() {
      if (state !== INITIAL) set(INITIAL);
      try {
        // Refuses here, in plain words, when the bot's model cannot see or privacy mode forbids.
        await deps.share.start();
        if (ended) return;
        unsubscribe.push(
          deps.desktop.onFrame((data) => {
            frame = data;
            void sendFrames();
          }),
          deps.desktop.onControl(control),
        );
        const begun = await deps.begin();
        if (ended) return;
        if (begun === "declined") return void end();
        if ("problem" in begun) {
          set({ problem: begun.problem });
          return void (await couldNotStart());
        }
        const session = await deps.session.start(begun.deviceId);
        if (ended) return void bestEffort("end Live", deps.session.end(session.sessionId));
        sessionId = session.sessionId;
        heartbeat = setInterval(() => void renew(), LIVE_RENEW_MS);
        unsubscribe.push(deps.ears.subscribe(heard));
        set({ phase: "listening" });
        listen();
      } catch (error) {
        if (ended) return;
        fail(error);
        await couldNotStart();
      }
    },
    onThread(next: ThreadSnapshot | null) {
      thread = next;
      react();
    },
    /** A tap on Approve or Skip: the only way a waiting action is settled. */
    async answer(answer: "allow" | "deny") {
      const approval = state.approval;
      if (!approval || ended) return;
      set({ approval: null });
      setWorking(true);
      try {
        await deps.thread.answer(approval, answer);
      } catch (error) {
        fail(error);
        set({ approval });
      }
    },
    end,
  };
}
export type LiveEngine = ReturnType<typeof createLiveEngine>;
