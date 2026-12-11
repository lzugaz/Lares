import { MIN_AGENT_QUALITY } from "./catalog.js";
import type { ModelFit } from "./types.js";

/**
 * Slowest generation speed that still feels usable for chat: about 6 words a second, close to
 * reading speed. Below it every reply is a wait, and agent work with many model calls is slower.
 */
export const MIN_CHAT_TOKENS_PER_SECOND = 8;

/** A reply shorter than this says too little about speed to trust. */
const MIN_MEASURED_TOKENS = 8;

/** Tokens per second from the counts Ollama reports (`eval_count`, `eval_duration` in ns). */
export function measuredTokensPerSecond(
  evalCount: unknown,
  evalDurationNs: unknown,
): number | undefined {
  const count = Number(evalCount);
  const duration = Number(evalDurationNs);
  if (!(count >= MIN_MEASURED_TOKENS) || !(duration > 0)) return undefined;
  return (count / duration) * 1e9;
}

export function isTooSlow(tokensPerSecond: number): boolean {
  return tokensPerSecond < MIN_CHAT_TOKENS_PER_SECOND;
}

/**
 * Smaller choices to try, best first, when `fit` turns out too slow: models that are estimated
 * faster and still good enough for agent work.
 */
export function stepDownFits(fits: readonly ModelFit[], fit: ModelFit, limit = 3): ModelFit[] {
  return fits
    .filter(
      (other) =>
        other.model.id !== fit.model.id &&
        other.model.quality >= MIN_AGENT_QUALITY &&
        other.estimatedTokensPerSecond > fit.estimatedTokensPerSecond,
    )
    .sort((a, b) => b.model.quality - a.model.quality)
    .slice(0, limit);
}
