import type { ModelFit } from "./types.js";

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

/**
 * Ollama's OpenAI-compatible endpoint cannot set the context window per request, so setup
 * creates a copy of the model with num_ctx baked in. Its name records the base model and window.
 */
export function contextVariantName(modelId: string, contextWindow: number): string {
  return `lares-${modelId.replace(/[:/]/g, "-")}:${Math.round(contextWindow / 1024)}k`;
}

interface LocalEnvInput {
  /** Ollama model name the deployment uses (the context variant). */
  modelName: string;
  fit: ModelFit;
  /** Extra vision model name and fit, for screenshot computer tools. */
  vision?: { modelName: string; fit: ModelFit };
  ollamaUrl?: string;
}

/**
 * The deployment-local model settings documented in docs/self-host-models.md. A localhost URL
 * also works under Docker Compose, which maps it to the host through RAKAZO_LOOPBACK_HOST.
 */
export function localModelEnv(input: LocalEnvInput): Record<string, string> {
  const { modelName, fit, vision } = input;
  const models = [
    modelName,
    ...(vision && vision.modelName !== modelName ? [vision.modelName] : []),
  ];
  const visionModels = [
    ...(fit.model.vision ? [modelName] : []),
    ...(vision && vision.modelName !== modelName ? [vision.modelName] : []),
  ];
  const reasoningModels = [
    ...(fit.model.reasoning ? [modelName] : []),
    ...(vision && vision.modelName !== modelName && vision.fit.model.reasoning
      ? [vision.modelName]
      : []),
  ];
  const contextWindow = Math.min(
    fit.contextWindow,
    vision ? vision.fit.contextWindow : Number.POSITIVE_INFINITY,
  );
  return {
    RAKAZO_LOCAL_MODELS: models.join(","),
    RAKAZO_LOCAL_MODELS_URL: `${trimSlash(input.ollamaUrl ?? DEFAULT_OLLAMA_URL)}/v1`,
    RAKAZO_LOCAL_CONTEXT_WINDOW: String(contextWindow),
    RAKAZO_LOCAL_MAX_TOKENS: String(Math.min(8192, Math.floor(contextWindow / 4))),
    RAKAZO_LOCAL_VISION_MODELS: visionModels.join(","),
    RAKAZO_LOCAL_REASONING_MODELS: reasoningModels.join(","),
    PI_DEFAULT_PROVIDER: "local",
    PI_DEFAULT_MODEL: modelName,
    PI_DEFAULT_CREDENTIALS: "host",
  };
}

const ENV_BLOCK_HEADER = "# Local model (written by `pnpm lares:setup`)";

/** Sets each key in a .env file's text, replacing an existing assignment or appending it. */
export function mergeEnvText(text: string, values: Record<string, string>): string {
  const remaining = new Map(Object.entries(values));
  const lines = text.split("\n").map((line) => {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
    const key = match?.[1];
    if (!key || !remaining.has(key)) return line;
    const value = remaining.get(key)!;
    remaining.delete(key);
    return `${key}=${value}`;
  });
  if (remaining.size === 0) return lines.join("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const appended = [...remaining].map(([key, value]) => `${key}=${value}`);
  const prefix = lines.length > 0 ? [...lines, ""] : [];
  return [...prefix, ENV_BLOCK_HEADER, ...appended, ""].join("\n");
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "").replace(/\/v1$/, "");
}
