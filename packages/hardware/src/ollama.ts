import { measuredTokensPerSecond } from "./speed-check.js";
import type { InstalledModel } from "./types.js";

/** Minimal client for Ollama's native API, used to pull and configure models during setup. */
export class OllamaClient {
  readonly baseUrl: string;

  constructor(
    url: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = url.replace(/\/+$/, "").replace(/\/v1$/, "");
  }

  /** Returns Ollama's version, or undefined when it is not reachable. */
  async version(): Promise<string | undefined> {
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/version`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return undefined;
      const body = (await response.json()) as { version?: unknown };
      return typeof body.version === "string" ? body.version : undefined;
    } catch {
      return undefined;
    }
  }

  /** The models Ollama has, with the size and build details it reports for each. */
  async installedModels(): Promise<InstalledModel[]> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/tags`);
    if (!response.ok) throw new Error(`Ollama answered ${response.status} listing models.`);
    const body = (await response.json()) as { models?: unknown };
    const entries = Array.isArray(body.models) ? (body.models as Record<string, unknown>[]) : [];
    return entries.flatMap((entry) => {
      if (typeof entry.name !== "string") return [];
      const details = (entry.details ?? {}) as Record<string, unknown>;
      return [
        {
          name: entry.name,
          ...(typeof entry.size === "number" && entry.size > 0 ? { sizeBytes: entry.size } : {}),
          ...(typeof details.parameter_size === "string"
            ? { parameterSize: details.parameter_size }
            : {}),
          ...(typeof details.quantization_level === "string"
            ? { quantization: details.quantization_level }
            : {}),
        },
      ];
    });
  }

  /** Names of the models Ollama has, such as "qwen3:8b". */
  async modelNames(): Promise<string[]> {
    return (await this.installedModels()).map((model) => model.name);
  }

  /** The longest context a model supports, or undefined when Ollama does not say. */
  async contextLength(name: string): Promise<number | undefined> {
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/show`, {
        method: "POST",
        signal: AbortSignal.timeout(3000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: name }),
      });
      if (!response.ok) return undefined;
      const body = (await response.json()) as { model_info?: Record<string, unknown> };
      for (const [key, value] of Object.entries(body.model_info ?? {})) {
        if (key.endsWith(".context_length") && typeof value === "number" && value > 0) return value;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  async hasModel(name: string): Promise<boolean> {
    const wanted = name.includes(":") ? name : `${name}:latest`;
    return (await this.modelNames()).includes(wanted);
  }

  /** Downloads a model, reporting progress as a fraction from 0 to 1 when Ollama sends sizes. */
  async pull(
    name: string,
    onProgress?: (status: string, fraction?: number) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/pull`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: name, stream: true }),
    });
    if (!response.ok || !response.body) {
      throw new Error(`Ollama answered ${response.status} pulling ${name}.`);
    }
    for await (const event of readNdjson(response.body)) {
      if (typeof event.error === "string")
        throw new Error(`Ollama could not pull ${name}: ${event.error}`);
      const status = typeof event.status === "string" ? event.status : "";
      const total = Number(event.total);
      const completed = Number(event.completed);
      onProgress?.(status, total > 0 && completed >= 0 ? completed / total : undefined);
    }
  }

  /**
   * Generates a short fixed reply and returns the speed Ollama measured for it, or undefined when
   * the model could not be run or the reply was too short to tell. Loading is not timed.
   */
  async measureSpeed(name: string, signal?: AbortSignal): Promise<number | undefined> {
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/generate`, {
        method: "POST",
        signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(300_000)]),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: name,
          prompt: "Write a short paragraph about why the sky is blue.",
          stream: false,
          options: { num_predict: 64, temperature: 0 },
        }),
      });
      if (!response.ok) return undefined;
      const body = (await response.json()) as { eval_count?: unknown; eval_duration?: unknown };
      return measuredTokensPerSecond(body.eval_count, body.eval_duration);
    } catch {
      if (signal?.aborted) throw signal.reason;
      return undefined;
    }
  }

  /** Creates `name` as a copy of `from` with a fixed context window. */
  async createWithContext(name: string, from: string, contextWindow: number): Promise<void> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/create`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: name,
        from,
        parameters: { num_ctx: contextWindow },
        stream: false,
      }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Ollama answered ${response.status} creating ${name}. ${detail}`.trim());
    }
  }
}

async function* readNdjson(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line) as Record<string, unknown>;
      newline = buffer.indexOf("\n");
    }
  }
  const rest = (buffer + decoder.decode()).trim();
  if (rest) yield JSON.parse(rest) as Record<string, unknown>;
}
