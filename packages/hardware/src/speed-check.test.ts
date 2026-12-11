import { describe, expect, it } from "vitest";
import { OllamaClient } from "./ollama.js";
import { recommendModels } from "./recommend.js";
import {
  isTooSlow,
  MIN_CHAT_TOKENS_PER_SECOND,
  measuredTokensPerSecond,
  stepDownFits,
} from "./speed-check.js";
import { GIB } from "./types.js";

describe("speed check", () => {
  it("turns Ollama's counts into tokens per second and ignores unusable ones", () => {
    expect(measuredTokensPerSecond(64, 8e9)).toBe(8);
    expect(measuredTokensPerSecond(3, 1e9)).toBeUndefined();
    expect(measuredTokensPerSecond(64, 0)).toBeUndefined();
    expect(measuredTokensPerSecond(undefined, 1e9)).toBeUndefined();
  });

  it("treats anything under the chat threshold as too slow", () => {
    expect(isTooSlow(MIN_CHAT_TOKENS_PER_SECOND - 0.1)).toBe(true);
    expect(isTooSlow(MIN_CHAT_TOKENS_PER_SECOND)).toBe(false);
  });

  it("steps down to faster models that still do agent work, best first", () => {
    const { fits, best } = recommendModels(
      {
        platform: "linux",
        arch: "x64",
        cpuModel: "Test CPU",
        cpuCores: 8,
        totalRamBytes: 16 * GIB,
        gpus: [],
        notes: [],
      },
      { kvCacheType: "q8_0" },
    );
    const smaller = stepDownFits(fits, best!);
    expect(smaller.length).toBeGreaterThan(0);
    for (const fit of smaller) {
      expect(fit.estimatedTokensPerSecond).toBeGreaterThan(best!.estimatedTokensPerSecond);
      expect(fit.model.id).not.toBe(best!.model.id);
    }
    expect(smaller.map((fit) => fit.model.quality)).toEqual(
      [...smaller.map((fit) => fit.model.quality)].sort((a, b) => b - a),
    );
  });

  it("measures speed through /api/generate with a short fixed request", async () => {
    const requests: { url: string; body: unknown }[] = [];
    const client = new OllamaClient("http://ollama.test", async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json({ eval_count: 64, eval_duration: 4e9 });
    });
    expect(await client.measureSpeed("lares-model:16k")).toBe(16);
    expect(requests).toEqual([
      {
        url: "http://ollama.test/api/generate",
        body: expect.objectContaining({
          model: "lares-model:16k",
          stream: false,
          options: { num_predict: 64, temperature: 0 },
        }),
      },
    ]);
  });

  it("reports no speed when the model cannot be run", async () => {
    const failing = new OllamaClient(
      "http://ollama.test",
      async () => new Response("", { status: 500 }),
    );
    expect(await failing.measureSpeed("m")).toBeUndefined();
    const down = new OllamaClient("http://ollama.test", async () => {
      throw new Error("down");
    });
    expect(await down.measureSpeed("m")).toBeUndefined();
  });
});
