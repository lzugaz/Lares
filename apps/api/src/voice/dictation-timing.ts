import { getLogger } from "@lares/logging";

/** Runs one transcription and logs where its time went, never the audio or the words. */
export async function timedDictation<T>(
  request: { provider: string; bytes: number; startedAt: number },
  run: () => Promise<T>,
): Promise<T> {
  const readyAt = performance.now();
  const result = await run();
  getLogger().info("voice transcribed", {
    provider: request.provider,
    bytes: request.bytes,
    setupMs: Math.round(readyAt - request.startedAt),
    transcribeMs: Math.round(performance.now() - readyAt),
  });
  return result;
}
