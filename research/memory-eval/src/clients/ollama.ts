/** The few Ollama endpoints the study uses: embeddings, streamed chat, version and loaded models. */
export class Ollama {
  constructor(readonly baseUrl: string) {}

  private async post(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(new URL(path, this.baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok)
      throw new Error(`Ollama ${path}: HTTP ${response.status} ${await response.text()}`);
    return response;
  }

  async embed(model: string, input: string[], signal?: AbortSignal): Promise<number[][]> {
    const response = await this.post("/api/embed", { model, input, truncate: true }, signal);
    const { embeddings } = (await response.json()) as { embeddings: number[][] };
    if (embeddings.length !== input.length)
      throw new Error("Ollama returned the wrong number of embeddings");
    return embeddings;
  }

  /**
   * One chat completion, streamed so time to first token can be measured. Temperature 0 and a
   * fixed seed; a fixed context size, because changing it between calls reloads the model.
   */
  async chat(input: {
    model: string;
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
    numCtx: number;
    seed: number;
    think: boolean;
    maxTokens?: number;
    format?: unknown;
    signal?: AbortSignal;
  }): Promise<ChatResult> {
    const started = performance.now();
    const response = await this.post(
      "/api/chat",
      {
        model: input.model,
        messages: input.messages,
        stream: true,
        think: input.think,
        ...(input.format ? { format: input.format } : {}),
        options: {
          temperature: 0,
          seed: input.seed,
          num_ctx: input.numCtx,
          ...(input.maxTokens ? { num_predict: input.maxTokens } : {}),
        },
      },
      input.signal,
    );
    let text = "";
    let firstTokenMs: number | undefined;
    let final: Record<string, number> = {};
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body!) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (!line) continue;
        const event = JSON.parse(line) as {
          message?: { content?: string; thinking?: string };
          done?: boolean;
          error?: string;
        };
        if (event.error) throw new Error(`Ollama chat: ${event.error}`);
        const piece = (event.message?.content ?? "") + (event.message?.thinking ?? "");
        if (piece && firstTokenMs === undefined) firstTokenMs = performance.now() - started;
        text += event.message?.content ?? "";
        if (event.done) final = event as unknown as Record<string, number>;
      }
    }
    return {
      text,
      ttftMs: firstTokenMs ?? performance.now() - started,
      totalMs: performance.now() - started,
      promptTokens: final.prompt_eval_count ?? 0,
      outputTokens: final.eval_count ?? 0,
      loadMs: (final.load_duration ?? 0) / 1e6,
      promptEvalMs: (final.prompt_eval_duration ?? 0) / 1e6,
      evalMs: (final.eval_duration ?? 0) / 1e6,
    };
  }

  async version(): Promise<string | undefined> {
    const response = await fetch(new URL("/api/version", this.baseUrl)).catch(() => undefined);
    return response?.ok ? ((await response.json()) as { version: string }).version : undefined;
  }

  /** Loaded models with their memory footprint, as Ollama reports it. */
  async loaded(): Promise<
    Array<{ name: string; size: number; size_vram: number; context_length?: number }>
  > {
    const response = await fetch(new URL("/api/ps", this.baseUrl)).catch(() => undefined);
    return response?.ok ? ((await response.json()) as { models: [] }).models : [];
  }

  /** Model digest and details, so a report names the exact weights. */
  async show(model: string): Promise<{ digest?: string; details?: unknown }> {
    const response = await this.post("/api/show", { model }).catch(() => undefined);
    if (!response) return {};
    const body = (await response.json()) as { details?: unknown; model_info?: unknown };
    const tags = await fetch(new URL("/api/tags", this.baseUrl))
      .then((r) => r.json() as Promise<{ models: Array<{ name: string; digest: string }> }>)
      .catch(() => ({ models: [] }));
    const digest = tags.models.find(
      (m) => m.name === model || m.name === `${model}:latest`,
    )?.digest;
    return { digest, details: body.details };
  }
}

export type ChatResult = {
  text: string;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  outputTokens: number;
  loadMs: number;
  promptEvalMs: number;
  evalMs: number;
};
