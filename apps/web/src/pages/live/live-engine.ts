import type { DesktopLiveControl } from "@lares/contracts";
import { isCallBargeIn, isInterimCallBargeIn, spokenMemory } from "@lares/core";
import type { ScreenHelperSession } from "../screen-helper/screen-helper-session";

/** Server transcription gives no words until the person stops, so it ends a turn sooner. */
const ENDPOINT_MS = { interim: 900, recorded: 700 };

export interface LiveSnapshot {
  phase: "starting" | "failed" | "listening" | "working" | "paused" | "ended";
  problem: string;
}

/** Everything Live reaches outside itself, so a session can be driven without a browser. */
export interface LiveDeps {
  /** Words that end Live when they are all that was said. */
  stopWords: readonly string[];
  begin(): Promise<{ deviceId: string | null } | { problem: string } | "declined">;
  helper: ScreenHelperSession;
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
    /** Lets go of the screen and Esc, leaving the bar open. */
    release(): void;
    close(): void;
    onControl(listener: (control: DesktopLiveControl) => void): () => void;
  };
  errorText(error: unknown): string;
}

const INITIAL: LiveSnapshot = { phase: "starting", problem: "" };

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

  function set(patch: Partial<LiveSnapshot>) {
    state = { ...state, ...patch };
    for (const watcher of watchers) watcher();
  }

  function teardown() {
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

  function heardAll(text: string) {
    if (ended) return;
    if (deps.stopWords.includes(plainWords(text))) return end();
    // A waiting step is settled by a tap; speech never answers it, nor throws it away.
    if (helper.state().ask) return;
    deps.voice.stop();
    set({ problem: "" });
    void helper.run(text, { deviceId });
  }

  function listen() {
    if (ended) return;
    deps.ears.listen({
      endpointMs: deps.ears.interim ? ENDPOINT_MS.interim : ENDPOINT_MS.recorded,
      onFinal: (text) => {
        // While Lares talks, only a real interruption is the person; the rest is echo.
        const echo = deps.voice.speaking() ? !isCallBargeIn(text) : spokenMemory.isEcho(text);
        if (text && !echo) heardAll(text);
        listen();
      },
    });
  }

  function heard(now: { transcript: string; error?: string; retryable?: boolean }) {
    if (now.error) {
      set({ problem: now.error });
      // Nothing else listens again after a lost attempt.
      if (now.retryable) listen();
      return;
    }
    if (now.transcript && !deps.voice.speaking() && state.phase !== "paused")
      helper.hear(now.transcript, { deviceId });
    if (now.transcript && deps.voice.speaking() && isInterimCallBargeIn(now.transcript))
      deps.voice.stop();
  }

  let shown = helper.state().status;
  /** The person's mouse and keys pause the work only while there is work. */
  function follow() {
    const { status, text } = helper.state();
    if (ended || status === shown) return;
    shown = status;
    const working = status === "working";
    deps.desktop.working(working);
    if (working || status === "asking") return set({ phase: "working" });
    if (state.phase !== "paused") set({ phase: "listening" });
    if (status !== "done" || !text) return;
    spokenMemory.remember(text);
    if (deps.voice.ready) deps.voice.say(text);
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
        unsubscribe.push(
          deps.desktop.onControl(control),
          helper.subscribe(follow),
          deps.ears.subscribe(heard),
        );
        set({ phase: "listening" });
        listen();
      } catch (error) {
        if (!ended) couldNotStart(deps.errorText(error));
      }
    },
    end,
  };
}
export type LiveEngine = ReturnType<typeof createLiveEngine>;
