import type { AdapterContext, FastDecisionProvider } from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";
import { OWNER_ATTENTION_QUESTION, OWNER_ATTENTION_VERSION } from "./owner-attention.prompt.js";

type OwnerAttentionLevel = "none" | "in-app" | "text" | "call";

interface OwnerAttentionState {
  /** What just happened to the bot. */
  event: "finished" | "needs_approval" | "stuck" | "failed";
  botName: string;
  /** What the bot was doing or what it reports, as plain text. */
  summary: string;
}

/**
 * How urgently the owner should hear about this moment, decided in one fast pass. Resolves to
 * undefined whenever the engine is missing, down, unsure or sends the case to review, so the
 * caller keeps what it did before. `text` and `call` are advice for the channels that carry
 * them; this never contacts anyone.
 */
export async function ownerAttention(
  provider: FastDecisionProvider | undefined,
  state: OwnerAttentionState,
  context: AdapterContext,
): Promise<OwnerAttentionLevel | undefined> {
  if (!provider) return undefined;
  try {
    const { answers } = await provider.decide(
      {
        state: { rubricVersion: OWNER_ATTENTION_VERSION, ...state },
        questions: { attention: OWNER_ATTENTION_QUESTION },
      },
      context,
    );
    const answer = answers.attention;
    if (!answer || answer.abstain || answer.route !== "auto") return undefined;
    return answer.value as OwnerAttentionLevel;
  } catch (error) {
    getLogger().warn("owner attention decision unavailable", { error });
    return undefined;
  }
}
