import { getLogger } from "@lares/logging";

/** The dictation each person has running, by user id. */
const running = new Map<string, AbortController>();

/**
 * Runs one transcription and logs where its time went, never the audio or the words. With a
 * `userId`, a person has one at a time: a newer one stops this one, which then has no words.
 */
export async function timedDictation(
  request: {
    userId: string | undefined;
    provider: string;
    bytes: number;
    startedAt: number;
    signal: AbortSignal | undefined;
  },
  run: (signal: AbortSignal | undefined) => Promise<{ text: string }>,
): Promise<{ text: string }> {
  const { userId, signal } = request;
  const turn = userId === undefined ? undefined : new AbortController();
  if (userId !== undefined && turn) {
    running.get(userId)?.abort();
    running.set(userId, turn);
  }
  const readyAt = performance.now();
  try {
    const result = await run(
      turn ? AbortSignal.any([turn.signal, ...(signal ? [signal] : [])]) : signal,
    );
    getLogger().info("voice transcribed", {
      provider: request.provider,
      bytes: request.bytes,
      setupMs: Math.round(readyAt - request.startedAt),
      transcribeMs: Math.round(performance.now() - readyAt),
    });
    return result;
  } catch (error) {
    // Superseded, not failed: whoever asked has a newer recording on its way.
    if (turn?.signal.aborted) return { text: "" };
    throw error;
  } finally {
    if (userId !== undefined && running.get(userId) === turn) running.delete(userId);
  }
}
