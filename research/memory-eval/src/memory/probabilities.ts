import type { AdapterContext, FastDecisionProvider, FastDecisionRequest } from "@lares/adapter-kit";
import type { MemoryEntry } from "@lares/adapters/memory-index";
import {
  MEMORY_RELEVANCE_VERSION,
  memoryRelevanceQuestion,
} from "@lares/adapters/memory-relevance-prompt";

/** Mirrors `DECISION_TEXT_CHARS` in the product's memory-selection.ts. */
const DECISION_TEXT_CHARS = 2_000;

export type RelevanceAnswer = {
  value: string;
  probability: number;
  abstain: boolean;
  route: string;
};

/**
 * P(needed) from an answer: `probability` is the probability of `value`, so a `not_needed`
 * answer counts as the rest. Route and abstain are ignored on purpose (that is the point of the
 * probability conditions); they are reported beside the result instead.
 */
export function pNeeded(answer: Pick<RelevanceAnswer, "value" | "probability"> | undefined) {
  if (!answer) return undefined;
  if (answer.value === "needed") return answer.probability;
  if (answer.value === "not_needed") return 1 - answer.probability;
  return undefined;
}

/**
 * The pool best first by P(needed). Ties keep the input (base) order; an entry with no answer
 * goes after every answered one, in base order, so a call that failed leaves the base order.
 */
export function rerankByProbability<T>(
  pool: readonly T[],
  probabilities: ReadonlyArray<number | undefined>,
): T[] {
  return pool
    .map((item, index) => ({ item, index, p: probabilities[index] }))
    .sort((a, b) => {
      if (a.p === undefined || b.p === undefined)
        return a.p === b.p ? a.index - b.index : a.p === undefined ? 1 : -1;
      return b.p - a.p || a.index - b.index;
    })
    .map(({ item }) => item);
}

/** Reciprocal rank fusion constant (Cormack et al., 2009), shared by `hybrid` and the `-fuse` conditions. */
export const RRF_K = 60;

/**
 * Pre-registered fusion: reciprocal rank fusion (same RRF_K as `hybrid`) of the base rank (the
 * pool order) and the rank by P(needed). Ranks start at 0. An entry with no answer takes its base
 * rank for both lists, so a call that failed (every answer missing) leaves exactly the base order
 * and a partly answered pool never ranks an unanswered entry on a guess. Ties in the fused score
 * keep the base order. Weights are equal and fixed; nothing is fitted on evaluation questions.
 */
export function fuseWithProbability<T>(
  pool: readonly T[],
  probabilities: ReadonlyArray<number | undefined>,
): T[] {
  const byP = pool
    .map((_, index) => index)
    .filter((index) => probabilities[index] !== undefined)
    .sort((a, b) => probabilities[b]! - probabilities[a]! || a - b);
  const pRank = new Map(byP.map((index, rank) => [index, rank]));
  return pool
    .map((item, index) => ({
      item,
      index,
      score: 1 / (RRF_K + index + 1) + 1 / (RRF_K + (pRank.get(index) ?? index) + 1),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ item }) => item);
}

function wellFormedSlice(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** The exact request of a probability call: message, earlier context and one question per entry. */
export function relevanceRequest(
  pool: ReadonlyArray<{ entry: MemoryEntry }>,
  query: { text: string; context?: string },
): FastDecisionRequest {
  return {
    state: {
      rubricVersion: MEMORY_RELEVANCE_VERSION,
      message: wellFormedSlice(query.text, DECISION_TEXT_CHARS),
      ...(query.context && { earlier: wellFormedSlice(query.context, DECISION_TEXT_CHARS) }),
    },
    questions: Object.fromEntries(
      pool.map(({ entry }, index) => [`e${index}`, memoryRelevanceQuestion(entry.text)]),
    ),
  };
}

/**
 * The product's relevance request (same state, same one question per candidate, same rubric
 * version) with a deadline the study chooses. One answer per pool entry, in pool order, or
 * undefined where the engine gave none; undefined overall when the call failed or ran past the
 * deadline. The call settles before this returns, so a late answer is never recorded under the
 * next question.
 */
export async function decideProbabilities(
  provider: FastDecisionProvider,
  pool: ReadonlyArray<{ entry: MemoryEntry }>,
  query: { text: string; context?: string },
  context: AdapterContext,
  deadlineMs: number,
): Promise<Array<RelevanceAnswer | undefined> | undefined> {
  if (!pool.length) return undefined;
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(deadlineMs)]);
  const decision = provider.decide(relevanceRequest(pool, query), { ...context, signal });
  const expired = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
  );
  try {
    const { answers } = await Promise.race([decision, expired]);
    return pool.map((_, index) => answers[`e${index}`]);
  } catch {
    await Promise.race([decision.catch(() => undefined), new Promise((r) => setTimeout(r, 1_000))]);
    return undefined;
  }
}
