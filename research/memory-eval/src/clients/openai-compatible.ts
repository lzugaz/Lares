/**
 * A chat completion from any OpenAI-compatible endpoint (a hosted judge, vLLM, llama.cpp, or
 * Ollama's /v1). The key, when needed, comes from the JUDGE_API_KEY environment variable so it
 * never lands in a run's saved config.
 */
export async function chatCompletion(input: {
  baseUrl: string;
  model: string;
  system: string;
  user: string;
  seed: number;
  /** Extra request fields, e.g. {"reasoning_effort":"low"}; recorded in the run config. */
  extra?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<string> {
  const key = process.env.JUDGE_API_KEY?.trim();
  const response = await fetch(`${input.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({
      model: input.model,
      temperature: 0,
      seed: input.seed,
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
      ...input.extra,
    }),
    signal: input.signal,
  });
  if (!response.ok)
    throw new Error(`Judge endpoint: HTTP ${response.status} ${await response.text()}`);
  const body = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return body.choices?.[0]?.message?.content ?? "";
}
