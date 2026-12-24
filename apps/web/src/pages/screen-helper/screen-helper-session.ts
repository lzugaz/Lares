import type {
  ScreenHelperEvent,
  ScreenHelperInput,
  ScreenHelperProblem,
  ScreenHelperStep,
} from "@lares/contracts";
import { SCREEN_HELPER_MAX_EARLIER } from "@lares/contracts";

export interface ScreenHelperApi {
  run(input: ScreenHelperInput, signal: AbortSignal): Promise<AsyncIterable<ScreenHelperEvent>>;
  answer(askId: string, allow: boolean): Promise<unknown>;
  errorText(error: unknown): string;
}

export interface ScreenHelperState {
  status: "idle" | "working" | "asking" | "done" | "failed";
  asked: string;
  steps: ScreenHelperStep[];
  text: string;
  /** What waits for the person's tap. */
  ask: { askId: string; steps: ScreenHelperStep[] } | null;
  declined: boolean;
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
  problem: null,
};
/** What is kept of each earlier turn: enough for "and now the other one". */
const EARLIER_CHARS = 2_000;

/**
 * Requests for this computer, one at a time, kept only in the window that made them: no bot, no
 * chat. A new request replaces the one still running.
 */
export function createScreenHelperSession(api: ScreenHelperApi) {
  let state = INITIAL;
  let current: AbortController | null = null;
  let earlier: { asked: string; answered: string }[] = [];
  const watchers = new Set<() => void>();

  function set(patch: Partial<ScreenHelperState>) {
    state = { ...state, ...patch };
    for (const watcher of watchers) watcher();
  }

  function take(event: ScreenHelperEvent) {
    switch (event.type) {
      case "step":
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
        });
      case "alive":
        return;
    }
  }

  function stop() {
    current?.abort();
    current = null;
    if (state.status === "working" || state.status === "asking")
      set({ status: "idle", ask: null, text: "" });
  }

  return {
    state: () => state,
    subscribe(watcher: () => void) {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
    async run(text: string, input: Pick<ScreenHelperInput, "deviceId" | "picture">) {
      stop();
      const running = new AbortController();
      const { signal } = running;
      current = running;
      set({ ...INITIAL, status: "working", asked: text });
      try {
        const events = await api.run({ text, earlier, ...input }, signal);
        for await (const event of events) {
          if (signal.aborted) return;
          take(event);
        }
        if (signal.aborted) return;
        // A stream that ends without a result was cut off.
        if (state.status === "working" || state.status === "asking")
          take({ type: "failed", problem: "failed" });
        else
          earlier = [
            ...earlier,
            { asked: text.slice(0, EARLIER_CHARS), answered: state.text.slice(0, EARLIER_CHARS) },
          ].slice(-SCREEN_HELPER_MAX_EARLIER);
      } catch (error) {
        if (!signal.aborted)
          set({ status: "failed", ask: null, problem: { message: api.errorText(error) } });
      } finally {
        if (current === running) current = null;
      }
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
export type ScreenHelperSession = ReturnType<typeof createScreenHelperSession>;
