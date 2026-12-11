import type {
  AdapterContext,
  FastDecisionAnswer,
  FastDecisionProvider,
  FastDecisionRequest,
  FastDecisionResult,
} from "@rakazo/adapter-kit";
import { DecisionProviderError } from "@rakazo/adapter-kit";
import { deadlineSignal } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import { readBodyCapped } from "../../../web/web-ssrf.js";

const answerSchema = z.object({
  choice: z.string(),
  probabilities: z.record(z.string(), z.number()).optional(),
  answer_confidence: z.number().optional(),
  confidence: z.number().optional(),
  prediction_set: z.array(z.string()).optional(),
  abstain: z.boolean().optional(),
  route: z.enum(["auto", "review"]).optional(),
});
const responseSchema = z.object({ answers: z.record(z.string(), z.unknown()) });

interface LayaDecisionOptions {
  /** Where the local server listens, with no path. */
  baseUrl: URL;
  apiKey?: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

/**
 * Talks to a local `laya-serve`, which answers the same `/v1/systemone` wire protocol as hosted
 * decision models. An answer without a route or abstain flag comes from a checkpoint that cannot
 * say it is unsure, so it is sent to review rather than trusted.
 */
export class LayaDecisionProvider implements FastDecisionProvider {
  constructor(private readonly options: LayaDecisionOptions) {}

  async decide(request: FastDecisionRequest, context: AdapterContext): Promise<FastDecisionResult> {
    try {
      const response = await (this.options.fetch ?? fetch)(
        new URL("/v1/systemone", this.options.baseUrl),
        {
          method: "POST",
          redirect: "error",
          signal: deadlineSignal(this.options.timeoutMs, context.signal),
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            ...(this.options.apiKey ? { Authorization: `Bearer ${this.options.apiKey}` } : {}),
          },
          body: JSON.stringify({ state: request.state, questions: request.questions }),
        },
      );
      if (!response.ok) {
        await bestEffort("close a decision engine error body", response.body?.cancel());
        throw new DecisionProviderError(
          response.status === 401 || response.status === 403
            ? "authentication"
            : response.status === 422
              ? "invalid"
              : response.status === 429 || response.status === 503
                ? "busy"
                : "unavailable",
        );
      }
      const parsed = responseSchema.parse(
        JSON.parse(
          new TextDecoder().decode(await readBodyCapped(response, 256_000, context.signal)),
        ),
      );
      const answers: Record<string, FastDecisionAnswer> = {};
      for (const [id, question] of Object.entries(request.questions)) {
        const answer = answerSchema.safeParse(parsed.answers[id]);
        if (!answer.success || !Object.hasOwn(question.criteria, answer.data.choice))
          throw new DecisionProviderError("invalid_response");
        const { choice, probabilities, prediction_set: set, abstain, route } = answer.data;
        const probability =
          probabilities?.[choice] ?? answer.data.answer_confidence ?? answer.data.confidence ?? 0;
        answers[id] = {
          value: choice,
          probability: Math.min(1, Math.max(0, probability)),
          abstain: abstain ?? false,
          predictionSet: set?.filter((option) => Object.hasOwn(question.criteria, option)) ?? [
            choice,
          ],
          route: route ?? "review",
        };
      }
      return { answers };
    } catch (error) {
      if (error instanceof DecisionProviderError) throw error;
      // Transport and validation errors can contain the supplied state.
      throw new DecisionProviderError("unavailable");
    }
  }
}
