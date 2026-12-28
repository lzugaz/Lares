import type { DesktopLiveControl } from "@lares/contracts";
import {
  endOfTurnSilenceMs,
  endsSpokenSentence,
  isCallBargeIn,
  isInterimCallBargeIn,
  sentenceKey,
  splitSentences,
  spokenMemory,
} from "@lares/core";
import type { ScreenHelperSession } from "../screen-helper/screen-helper-session";
import { isWholeScreenRequest } from "../screen-helper/screen-helper-session";

/**
 * The quiet gap where the words don't say whether they are finished. Server transcription gives
 * none until the person stops, so it ends a turn sooner.
 */
const ENDPOINT_MS = { interim: 900, recorded: 700 };
/** A plain command is usually done before this, and then its result says enough. */
const PLAIN_ACKNOWLEDGE_MS = 1_200;

export interface LiveSnapshot {
  phase: "starting" | "failed" | "listening" | "working" | "paused" | "ended";
  problem: string;
  /** The microphone was lost and nothing is listening. */
  deaf: boolean;
}

/** Everything Live reaches outside itself, so a session can be driven without a browser. */
export interface LiveDeps {
  /** Words that end Live when they are all that was said. */
  stopWords: readonly string[];
  begin(): Promise<{ deviceId: string | null } | { problem: string } | "declined">;
  helper: ScreenHelperSession;
  ears: {
    listen(options: {
      endpointMs: (text: string) => number;
      onFinal: (text: string) => void;
      /** Set while Lares talks: called once the person clearly speaks over it. */
      onVoice?: () => void;
    }): void;
    /** Lares starts or stops talking while the microphone is open. */
    playbackStarted(onVoice: () => void): void;
    playbackEnded(): void;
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
    /** Said after whatever is already being said. */
    say(text: string): void;
    stop(): void;
    /** Whether Lares can be heard, from a voice the microphone can tell from the person's. */
    subscribe(listener: (playing: boolean) => void): () => void;
    words: Record<"onIt" | "oneMoment" | "done" | "sent" | "approval" | "failed", string>;
    ready: boolean;
  };
  desktop: {
    working(active: boolean): void;
    /** Lets go of the screen and Esc, leaving the bar open. */
    release(): void;
    close(): void;
    onControl(listener: (control: DesktopLiveControl) => void): () => void;
  };
  errorText(error: unknown): string;
}

const INITIAL: LiveSnapshot = { phase: "starting", problem: "", deaf: false };

const plainWords = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

/**
 * One Live session in the floating bar: it listens, has what was said done on this computer, and
 * says what came of it. No bot takes part and nothing is written to a chat.
 */
export function createLiveEngine(deps: LiveDeps) {
  const { helper } = deps;
  let state = INITIAL;
  const watchers = new Set<() => void>();
  let deviceId: string | null = null;
  let ended = false;
  const unsubscribe: (() => void)[] = [];
  let playing = false;
  /** Sentences of this request already said. */
  let said = new Set<string>();
  let acknowledged = false;
  let acknowledge: ReturnType<typeof setTimeout> | undefined;
  /** An acknowledgement to say as soon as the work itself starts. */
  let owed: (() => void) | null = null;

  function set(patch: Partial<LiveSnapshot>) {
    state = { ...state, ...patch };
    for (const watcher of watchers) watcher();
  }

  function teardown() {
    clearTimeout(acknowledge);
    for (const off of unsubscribe.splice(0)) off();
    helper.reset();
    deps.ears.stop();
    deps.voice.stop();
  }

  /** The bar stays to say why and to offer another try. */
  function couldNotStart(problem: string) {
    deps.desktop.release();
    teardown();
    set({ phase: "failed", problem });
  }

  function end() {
    if (ended) return;
    ended = true;
    set({ phase: "ended" });
    teardown();
    deps.desktop.close();
  }

  function say(line: string) {
    if (!deps.voice.ready) return;
    spokenMemory.remember(line);
    deps.voice.say(line);
  }

  /** Says at once that the request was heard, unless it is likely done before the words are. */
  function acknowledgeSoon(text: string) {
    said = new Set();
    acknowledged = false;
    owed = null;
    clearTimeout(acknowledge);
    const speak = () => {
      if (ended || said.size || helper.state().status !== "working") return;
      owed = null;
      acknowledged = true;
      const { oneMoment, onIt } = deps.voice.words;
      say(/[?？؟]\s*$/u.test(text) ? oneMoment : onIt);
    };
    if (isWholeScreenRequest(text)) acknowledge = setTimeout(speak, PLAIN_ACKNOWLEDGE_MS);
    else {
      // What was already opening ends first, and the rest starts after it.
      owed = speak;
      speak();
    }
  }

  function heardAll(text: string) {
    if (ended) return;
    if (deps.stopWords.includes(plainWords(text))) return end();
    // A waiting step is settled by a tap; speech never answers it, nor throws it away.
    if (helper.state().ask) return;
    // A cough or an "uh-huh" does not throw away work under way.
    if (helper.state().status === "working" && !isCallBargeIn(text)) return;
    deps.voice.stop();
    set({ problem: "" });
    void helper.run(text, { deviceId });
    acknowledgeSoon(text);
  }

  function listen() {
    if (ended) return;
    deps.ears.listen({
      endpointMs: (text) =>
        endOfTurnSilenceMs({
          text,
          unsureMs: deps.ears.interim ? ENDPOINT_MS.interim : ENDPOINT_MS.recorded,
        }),
      onFinal: (text) => {
        // While Lares talks, only a real interruption is the person; the rest is echo.
        const echo = deps.voice.speaking() ? !isCallBargeIn(text) : spokenMemory.isEcho(text);
        if (text && !echo) heardAll(text);
        listen();
      },
      ...(playing ? { onVoice: deps.voice.stop } : {}),
    });
  }

  function played(now: boolean) {
    playing = now;
    if (now) deps.ears.playbackStarted(deps.voice.stop);
    else deps.ears.playbackEnded();
  }

  function heard(now: { transcript: string; error?: string; retryable?: boolean }) {
    if (now.error) {
      set({ problem: now.error, deaf: !now.retryable });
      // Nothing else listens again after a lost attempt.
      if (now.retryable) listen();
      return;
    }
    if (now.transcript && !deps.voice.speaking() && state.phase !== "paused")
      helper.hear(now.transcript, { deviceId });
    if (now.transcript && deps.voice.speaking() && isInterimCallBargeIn(now.transcript))
      deps.voice.stop();
  }

  let written = { text: "", steps: 0 };
  /** Says each sentence as soon as it is finished, while the rest is still being written. */
  function sayWritten() {
    const { status, text, steps } = helper.state();
    if (text !== written.text) written = { text, steps: steps.length };
    if (!text) return;
    // Nothing is added to a text once a step follows it or the request is over.
    const whole = status !== "working" || steps.length > written.steps || endsSpokenSentence(text);
    const sentences = splitSentences(text);
    for (const sentence of whole ? sentences : sentences.slice(0, -1)) {
      const key = sentenceKey(sentence);
      if (!key || said.has(key)) continue;
      said.add(key);
      say(sentence);
    }
  }

  let shown = helper.state().status;
  /** The person's mouse and keys pause the work only while there is work. */
  function follow() {
    const { status, text, declined, unchecked } = helper.state();
    if (ended) return;
    sayWritten();
    if (status === shown) return;
    shown = status;
    const working = status === "working";
    deps.desktop.working(working);
    if (status === "asking") say(deps.voice.words.approval);
    if (working) owed?.();
    if (working || status === "asking") return set({ phase: "working" });
    clearTimeout(acknowledge);
    // Checking a step may have made a model on this computer let go of its instructions.
    if (status === "done" || status === "failed") helper.prepare({ deviceId });
    if (state.phase !== "paused") set({ phase: "listening" });
    if (status === "failed") say(deps.voice.words.failed);
    // "On it" is followed by how it went, even when there is nothing else to tell.
    if (status === "done" && !text && !declined && acknowledged)
      say(unchecked ? deps.voice.words.sent : deps.voice.words.done);
  }

  function control(next: DesktopLiveControl) {
    if (next === "stop") return end();
    if (next === "resumed") return helper.resume();
    set({ phase: "paused" });
    helper.pause();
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
        const begun = await deps.begin();
        if (ended) return;
        if (begun === "declined") return end();
        if ("problem" in begun) return couldNotStart(begun.problem);
        deviceId = begun.deviceId;
        helper.prepare({ deviceId });
        unsubscribe.push(
          deps.desktop.onControl(control),
          helper.subscribe(follow),
          deps.ears.subscribe(heard),
          deps.voice.subscribe(played),
        );
        set({ phase: "listening" });
        listen();
      } catch (error) {
        if (!ended) couldNotStart(deps.errorText(error));
      }
    },
    end,
    /** Tries the microphone again after it was lost. */
    listenAgain() {
      set({ problem: "", deaf: false });
      listen();
    },
  };
}
export type LiveEngine = ReturnType<typeof createLiveEngine>;
