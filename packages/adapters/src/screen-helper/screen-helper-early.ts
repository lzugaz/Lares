import type {
  HostScreenFailure,
  HostScreenRunResult,
  HostScreenStep,
} from "../computers/screens/host-screen.js";

/**
 * The items of a top-level array in JSON that is still being written: only those already closed,
 * and whether another has begun after them. Null once the text can't be such JSON.
 */
export function writtenItems(
  json: string,
  key: string,
): { items: unknown[]; more: boolean } | null {
  const items: unknown[] = [];
  let depth = 0;
  let inText = false;
  let textFrom = 0;
  /** The last whole string at the top level, which a colon makes a name. */
  let word = "";
  let name = "";
  let itemFrom = -1;
  for (let at = 0; at < json.length; at += 1) {
    const char = json[at]!;
    if (inText) {
      if (char === "\\") at += 1;
      else if (char === '"') {
        inText = false;
        if (depth === 1) word = json.slice(textFrom, at);
      }
      continue;
    }
    const inArray = depth === 2 && name === key;
    if (char === '"') {
      inText = true;
      textFrom = at + 1;
    } else if (char === ":" && depth === 1) name = word;
    else if (char === "," && depth === 1) name = "";
    else if (char === "{" || char === "[") {
      if (depth === 1 && name === key && char !== "[") return null;
      if (inArray) itemFrom = at;
      depth += 1;
    } else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 2 && name === key && itemFrom >= 0) {
        try {
          items.push(JSON.parse(json.slice(itemFrom, at + 1)));
        } catch {
          return null;
        }
        itemFrom = -1;
      } else if (depth === 1 && name === key) return { items, more: false };
    }
  }
  return { items, more: itemFrom >= 0 };
}

interface EarlyOutcome {
  /** Nothing more of it may start: its reply was lost, or the task is over. */
  halted?: boolean;
  /** Steps that ran, in order. */
  steps: HostScreenStep[];
  front?: string;
  /** Why the step after them did not run; nothing after it was tried. */
  failed?: HostScreenFailure | { completed: 0; missing: string[] };
}

/**
 * Runs the steps of a call while the model still writes the rest of it. A step starts only when it
 * is whole, valid, allowed without the person's tap, and followed by another one; the last step
 * always waits for the finished call. Steps never overlap.
 */
export function createEarlySteps(options: {
  /** The step if it may run now without asking, or null: nothing after it runs early either. */
  accept: (written: unknown) => HostScreenStep | null;
  run: (step: HostScreenStep) => Promise<HostScreenRunResult>;
}) {
  let reply = 0;
  let accepted: HostScreenStep[] = [];
  let closed = false;
  let over = false;
  let outcome: EarlyOutcome = { steps: [] };
  let working: Promise<void> = Promise.resolve();
  let thrown: { error: unknown } | undefined;

  async function runNext(step: HostScreenStep, into: EarlyOutcome) {
    if (into.failed || into.halted || thrown) return;
    try {
      const result = await options.run(step);
      if ("missing" in result || "error" in result) into.failed = result;
      else {
        into.steps.push(step);
        into.front = result.front ?? into.front;
      }
    } catch (error) {
      thrown = { error };
    }
  }

  return {
    /** Lets nothing else start. */
    stop() {
      over = true;
      outcome.halted = true;
    },
    written(call: { reply: number; json: string }) {
      if (call.reply !== reply) {
        reply = call.reply;
        // What ran for a reply that was lost stays on record for the next call, which decides.
        closed = accepted.length > 0;
        if (closed) outcome.halted = true;
      }
      if (closed || over) return;
      const seen = writtenItems(call.json, "steps");
      if (!seen) {
        closed = true;
        return;
      }
      const ready = seen.more ? seen.items : seen.items.slice(0, -1);
      for (const item of ready.slice(accepted.length)) {
        const step = options.accept(item);
        if (!step) {
          closed = true;
          return;
        }
        accepted.push(step);
        const into = outcome;
        working = working.then(() => runNext(step, into));
      }
    },
    /** What ran for the call now being executed, once it is over. Each step is handed out once. */
    async take(): Promise<EarlyOutcome> {
      const taken = outcome;
      outcome = { steps: [] };
      accepted = [];
      closed = true;
      await working;
      if (thrown) {
        const { error } = thrown;
        thrown = undefined;
        throw error;
      }
      return taken;
    },
  };
}

/** Whether a call begins with exactly the steps that already ran. */
export function beginsWith(steps: readonly HostScreenStep[], ran: readonly HostScreenStep[]) {
  return ran.every((step, index) => JSON.stringify(step) === JSON.stringify(steps[index]));
}
