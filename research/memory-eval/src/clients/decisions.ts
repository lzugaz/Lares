import type {
  AdapterContext,
  FastDecisionProvider,
  FastDecisionRequest,
  FastDecisionResult,
} from "@lares/adapter-kit";
import { createLayaDecisionProvider } from "@lares/adapters/laya-config";

/** The product's own deadline for one batched relevance call (`MEMORY_DECISION_DEADLINE_MS`). */
export const PRODUCT_DECISION_DEADLINE_MS = 1_500;

export type DecisionCall = {
  ms: number;
  questions: number;
  ok: boolean;
  error?: string;
  answers?: Record<string, { value: string; probability: number; abstain: boolean; route: string }>;
};

/** Records every call a selector makes, so a run reports engine latency, errors and answers. */
export class RecordingDecisions implements FastDecisionProvider {
  calls: DecisionCall[] = [];
  constructor(private readonly inner: FastDecisionProvider) {}

  async decide(request: FastDecisionRequest, context: AdapterContext): Promise<FastDecisionResult> {
    const started = performance.now();
    const questions = Object.keys(request.questions).length;
    try {
      const result = await this.inner.decide(request, context);
      this.calls.push({
        ms: performance.now() - started,
        questions,
        ok: true,
        answers: Object.fromEntries(
          Object.entries(result.answers).map(([id, a]) => [
            id,
            { value: a.value, probability: a.probability, abstain: a.abstain, route: a.route },
          ]),
        ),
      });
      return result;
    } catch (error) {
      this.calls.push({
        ms: performance.now() - started,
        questions,
        ok: false,
        error: String(error),
      });
      throw error;
    }
  }

  take(): DecisionCall[] {
    const calls = this.calls;
    this.calls = [];
    return calls;
  }
}

const WORD = /[\p{L}\p{N}]{4,}/gu;

/**
 * NOT LAYA. A plumbing stand-in that says a note is needed when it shares a word of four or more
 * letters with the message. It exists only to exercise the Laya code path where no Laya server
 * can run; nothing measured with it says anything about Laya.
 */
export class StubDecisions implements FastDecisionProvider {
  async decide(request: FastDecisionRequest): Promise<FastDecisionResult> {
    const state = typeof request.state === "string" ? request.state : JSON.stringify(request.state);
    const words = new Set(state.toLowerCase().match(WORD) ?? []);
    const answers: FastDecisionResult["answers"] = {};
    for (const [id, question] of Object.entries(request.questions)) {
      const note = question.instructions.split("Note:").at(-1) ?? "";
      const shared = (note.toLowerCase().match(WORD) ?? []).some((word) => words.has(word));
      answers[id] = {
        value: shared ? "needed" : "not_needed",
        probability: shared ? 0.8 : 0.7,
        abstain: false,
        predictionSet: [shared ? "needed" : "not_needed"],
        route: "auto",
      };
    }
    return { answers };
  }
}

/**
 * The real engine through the product adapter, or the stub; `url` is the Laya server address.
 * With `deadlineMs` the request is cut at that time instead of the adapter's own fixed 3 s, so a
 * study call can wait longer than the product would (the adapter offers no option for it).
 */
export async function createDecisions(
  kind: "laya" | "stub",
  url: string,
  options: { deadlineMs?: number } = {},
): Promise<FastDecisionProvider> {
  if (kind === "stub") return new StubDecisions();
  const { deadlineMs } = options;
  const provider = await createLayaDecisionProvider(
    { LARES_DECISION_URL: url },
    deadlineMs === undefined
      ? undefined
      : (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(deadlineMs) }),
  );
  if (!provider) throw new Error(`Not a usable decision engine address: ${url}`);
  return provider;
}

/** Laya's `/health` body (it names the version and model) or undefined when it is down. */
export async function decisionEngineHealth(url: string): Promise<unknown> {
  const response = await fetch(new URL("/health", url)).catch(() => undefined);
  if (!response?.ok) return undefined;
  return response.json().catch(() => ({}));
}
