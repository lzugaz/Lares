import type {
  ScreenHelperEvent,
  ScreenHelperInput,
  ScreenHelperProblem,
  ScreenHelperStep,
} from "@lares/contracts";
import { SCREEN_HELPER_MAX_EARLIER, SCREEN_HELPER_MAX_EARLIER_STEPS } from "@lares/contracts";
import { afterLeadingCommand, leadingScreenCommand, matchScreenRequest } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";

export interface ScreenHelperApi {
  run(input: ScreenHelperInput, signal: AbortSignal): Promise<AsyncIterable<ScreenHelperEvent>>;
  answer(askId: string, allow: boolean): Promise<unknown>;
  /** Has a model on the person's own hardware ready before the first request. */
  prepare(input: Pick<ScreenHelperInput, "deviceId">): Promise<unknown>;
  errorText(error: unknown): string;
}

export interface ScreenHelperState {
  /** `paused`: the person is using their computer; it goes on when they rest. */
  status: "idle" | "paused" | "working" | "asking" | "done" | "failed";
  asked: string;
  steps: ScreenHelperStep[];
  text: string;
  /** What waits for the person's tap. */
  ask: { askId: string; steps: ScreenHelperStep[] } | null;
  declined: boolean;
  /** Done, with nothing to show that the last step worked. */
  unchecked: boolean;
  /** The person stopped it before it was done. */
  stopped: boolean;
  /** Why it stopped: a known problem with its own words, or the server could not be asked. */
  problem: { kind: ScreenHelperProblem; detail?: string } | { message: string } | null;
}

const INITIAL: ScreenHelperState = {
  status: "idle",
  asked: "",
  steps: [],
  text: "",
  ask: null,
  declined: false,
  unchecked: false,
  stopped: false,
  problem: null,
};
/** What is kept of each earlier turn: enough for "and now the other one". */
const EARLIER_CHARS = 2_000;

type Target = Pick<ScreenHelperInput, "deviceId" | "picture">;

/**
 * Requests for this computer, one at a time, kept only in the window that made them: no bot, no
 * chat. A new request replaces the one still running.
 */
export function createScreenHelperSession(api: ScreenHelperApi) {
  let state = INITIAL;
  let current: AbortController | null = null;
  /** What it said between steps, which is what a long request has found out so far. */
  let notes: string[] = [];
  let earlier: NonNullable<ScreenHelperInput["earlier"]> = [];
  let target: Target = { deviceId: null };
  /** The opening words already acted on while the person still speaks. */
  let begun: { said: string; done: Promise<void> } | null = null;
  const watchers = new Set<() => void>();

  function set(patch: Partial<ScreenHelperState>) {
    state = { ...state, ...patch };
    for (const watcher of watchers) watcher();
  }

  function take(event: ScreenHelperEvent) {
    switch (event.type) {
      case "step":
        if (state.text && notes.at(-1) !== state.text) notes.push(state.text);
        return set({ status: "working", ask: null, steps: [...state.steps, event.step] });
      case "ask":
        return set({ status: "asking", ask: { askId: event.askId, steps: event.steps } });
      case "text":
        return set({ text: event.text });
      case "failed":
        return set({
          status: "failed",
          ask: null,
          text: "",
          problem: { kind: event.problem, detail: event.detail },
        });
      case "done":
        return set({
          status: "done",
          ask: null,
          text: event.text ?? "",
          declined: event.declined === true,
          unchecked: event.unchecked === true,
        });
      case "alive":
        return;
    }
  }

  /** What was asked and came of it, for "no, the other one" and for going on after a pause. */
  function remember(stopped: boolean) {
    earlier = [
      ...earlier,
      {
        asked: state.asked.slice(0, EARLIER_CHARS),
        answered: (stopped ? notes.join("\n") : state.text).slice(-EARLIER_CHARS),
        did: state.steps.slice(-SCREEN_HELPER_MAX_EARLIER_STEPS),
        ...(stopped ? { stopped } : {}),
      },
    ].slice(-SCREEN_HELPER_MAX_EARLIER);
  }

  function halt(status: "idle" | "paused") {
    begun = null;
    const busy = state.status === "working" || state.status === "asking";
    if (busy) remember(true);
    current?.abort();
    current = null;
    if (busy || state.status === "paused")
      set({ status, ask: null, text: "", stopped: status === "idle" });
  }
  const stop = () => halt("idle");

  async function start(text: string, input: Target, continuing = false) {
    stop();
    const running = new AbortController();
    const { signal } = running;
    current = running;
    target = input;
    notes = [];
    set({ ...INITIAL, status: "working", asked: text });
    try {
      const events = await api.run(
        { text, earlier, ...input, ...(continuing ? { continuing } : {}) },
        signal,
      );
      for await (const event of events) {
        if (signal.aborted) return;
        take(event);
      }
      if (signal.aborted) return;
      // A stream that ends without a result was cut off.
      if (state.status === "working" || state.status === "asking")
        take({ type: "failed", problem: "failed" });
      else remember(false);
    } catch (error) {
      if (!signal.aborted)
        set({ status: "failed", ask: null, problem: { message: api.errorText(error) } });
    } finally {
      if (current === running) current = null;
    }
  }

  return {
    state: () => state,
    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    /** The person is about to ask for something: nothing waits for this, and it may fail. */
    prepare({ deviceId }: Target) {
      void bestEffort("prepare the screen helper's model", api.prepare({ deviceId }));
    },
    async run(text: string, input: Target) {
      const opening = begun;
      const rest = opening && afterLeadingCommand(text, opening.said);
      if (!opening || rest === null) return start(text, input);
      await opening.done;
      // Stopped, or replaced by something newer, while it was opening.
      if (begun !== opening) return;
      begun = null;
      if (state.status !== "done") return start(text, input);
      if (rest) await start(rest, input);
    },
    /**
     * Words as they are being spoken. What plainly opens something starts before the sentence is
     * over; `run` then does the rest.
     */
    hear(partial: string, input: Target) {
      if (begun || state.status === "working" || state.status === "asking") return;
      // Opening something is said the same way on every platform.
      const lead = leadingScreenCommand(partial, "win32");
      if (!lead?.steps.every((step) => step.kind === "open" || step.kind === "url")) return;
      const done = start(lead.said, input);
      begun = { said: lead.said, done };
    },
    /** The person took their mouse or keyboard back. */
    pause: () => halt("paused"),
    /** They have let go of them again: whatever was in hand goes on. */
    resume() {
      if (state.status === "paused") void start(state.asked, target, true);
    },
    /** A tap on Allow or Skip: the only way a waiting step is settled. */
    async answer(allow: boolean) {
      const { ask } = state;
      if (!ask) return;
      set({ status: "working", ask: null });
      try {
        await api.answer(ask.askId, allow);
      } catch (error) {
        // Stopping also refuses the step that was waiting.
        stop();
        set({ status: "failed", problem: { message: api.errorText(error) } });
      }
    },
    stop,
    /** Forgets everything, for the next time the box opens. */
    reset() {
      stop();
      earlier = [];
      set(INITIAL);
    },
  };
}

/** Whether these words can be done as they stand, so nobody waits to hear if more is coming. */
export const isWholeScreenRequest = (text: string) => matchScreenRequest(text, "win32") !== null;

export type ScreenHelperSession = ReturnType<typeof createScreenHelperSession>;
