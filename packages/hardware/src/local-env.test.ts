import { describe, expect, it } from "vitest";
import { MODEL_CATALOG } from "./catalog.js";
import { contextVariantName, localModelEnv, mergeEnvText } from "./local-env.js";
import type { ModelFit } from "./types.js";

function fitOf(id: string, contextWindow = 32_768): ModelFit {
  const model = MODEL_CATALOG.find((entry) => entry.id === id)!;
  return {
    model,
    placement: "gpu",
    contextWindow,
    requiredBytes: model.sizeBytes,
    estimatedTokensPerSecond: 40,
    speed: "fast",
  };
}

describe("localModelEnv", () => {
  it("makes the local model the deployment default", () => {
    const name = contextVariantName("qwen3:8b", 32_768);
    expect(name).toBe("lares-qwen3-8b:32k");
    expect(localModelEnv({ modelName: name, fit: fitOf("qwen3:8b") })).toEqual({
      RAKAZO_LOCAL_MODELS: name,
      RAKAZO_LOCAL_MODELS_URL: "http://127.0.0.1:11434/v1",
      RAKAZO_LOCAL_CONTEXT_WINDOW: "32768",
      RAKAZO_LOCAL_MAX_TOKENS: "8192",
      RAKAZO_LOCAL_VISION_MODELS: "",
      RAKAZO_LOCAL_REASONING_MODELS: name,
      PI_DEFAULT_PROVIDER: "local",
      PI_DEFAULT_MODEL: name,
      PI_DEFAULT_CREDENTIALS: "host",
    });
  });

  it("adds a vision model and uses the smaller context window of the two", () => {
    const env = localModelEnv({
      modelName: "main",
      fit: fitOf("qwen3:14b"),
      vision: { modelName: "eyes", fit: fitOf("qwen3-vl:8b", 16_384) },
      ollamaUrl: "http://gpu-box:11434/v1/",
    });
    expect(env).toMatchObject({
      RAKAZO_LOCAL_MODELS: "main,eyes",
      RAKAZO_LOCAL_MODELS_URL: "http://gpu-box:11434/v1",
      RAKAZO_LOCAL_CONTEXT_WINDOW: "16384",
      RAKAZO_LOCAL_MAX_TOKENS: "4096",
      RAKAZO_LOCAL_VISION_MODELS: "eyes",
      RAKAZO_LOCAL_REASONING_MODELS: "main",
    });
  });
});

describe("mergeEnvText", () => {
  it("replaces existing assignments in place and appends the rest", () => {
    const before = "# Models\nPI_DEFAULT_PROVIDER=openrouter\nexport PI_DEFAULT_MODEL=x\nOTHER=1\n";
    expect(
      mergeEnvText(before, { PI_DEFAULT_PROVIDER: "local", PI_DEFAULT_MODEL: "m", NEW_KEY: "v" }),
    ).toBe(
      "# Models\nPI_DEFAULT_PROVIDER=local\nPI_DEFAULT_MODEL=m\nOTHER=1\n\n" +
        "# Local model (written by `pnpm lares:setup`)\nNEW_KEY=v\n",
    );
  });

  it("leaves commented examples alone", () => {
    expect(mergeEnvText("# PI_DEFAULT_MODEL=example\n", { PI_DEFAULT_MODEL: "m" })).toContain(
      "# PI_DEFAULT_MODEL=example\n\n# Local model",
    );
  });
});
