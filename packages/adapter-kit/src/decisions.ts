import type { AgentUsage, ModelCallObserver } from "./agent-runtime.js";
import type { AdapterContext } from "./types.js";

/** A bounded semantic choice. Callers own criteria and the policy applied to an answer. */
export interface DecisionQuestion {
  type: "choice";
  instructions: string;
  criteria: Record<string, string>;
}
export interface DecisionRequest {
  model: string;
  state: Record<string, unknown>;
  questions: Record<string, DecisionQuestion>;
}
export interface DecisionAnswer {
  type: "choice";
  choice: string;
  confidence?: number;
}
export interface DecisionResult {
  model: string;
  answers: Record<string, DecisionAnswer>;
  usage?: AgentUsage;
}
export interface DecisionProvider {
  decide(request: DecisionRequest, context: AdapterContext): Promise<DecisionResult>;
}
export interface DecisionProviderOptions {
  apiKey: string;
  /** Route only to hosts that keep no prompts; a provider that cannot enforce this refuses it. */
  zeroDataRetention?: boolean;
  fetch?: typeof fetch;
  callObserver?: ModelCallObserver;
  onUsage?: (
    event: AgentUsage & { type: "usage"; provider: string; model: string; callId: string },
  ) => Promise<unknown>;
}

/** One answer from a fast, calibrated decider. Callers gate on `route`, never on `probability`. */
export interface FastDecisionAnswer {
  value: string;
  /** Calibrated probability of `value`. */
  probability: number;
  /** The decider declines to commit. */
  abstain: boolean;
  /** Every option the answer could still be; one option means the decider is sure. */
  predictionSet: string[];
  /** `auto` when the answer can be acted on; `review` when something else should decide. */
  route: "auto" | "review";
}
export interface FastDecisionRequest {
  state: Record<string, unknown> | string;
  questions: Record<string, DecisionQuestion>;
}
export interface FastDecisionResult {
  answers: Record<string, FastDecisionAnswer>;
}

/**
 * A small model that answers bounded questions in one cheap pass, with calibrated confidence and
 * a way to say "not sure". It never replaces a check that guards an action: callers fall back to
 * their existing behavior when it is unavailable, abstains or routes to review. Failures throw
 * `DecisionProviderError`.
 */
export interface FastDecisionProvider {
  decide(request: FastDecisionRequest, context: AdapterContext): Promise<FastDecisionResult>;
}

export class DecisionProviderError extends Error {
  constructor(
    readonly kind: "authentication" | "invalid" | "invalid_response" | "busy" | "unavailable",
  ) {
    super("Decision provider could not complete the request");
  }
}
