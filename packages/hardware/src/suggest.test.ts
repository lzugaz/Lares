import { describe, expect, it } from "vitest";
import { MODEL_CATALOG } from "./catalog.js";
import { appleSiliconGpu } from "./detect.js";
import { catalogModelFor, suggestModel } from "./suggest.js";
import type { Hardware } from "./types.js";
import { GIB } from "./types.js";

const mac = (ramGb: number, chip: string): Hardware => ({
  platform: "darwin",
  arch: "arm64",
  cpuModel: "",
  cpuCores: 10,
  totalRamBytes: ramGb * GIB,
  gpus: [appleSiliconGpu(`Apple ${chip}`, ramGb * GIB)],
  notes: [],
});
const cpuOnly = (ramGb: number): Hardware => ({ ...mac(ramGb, "M1"), gpus: [] });

describe("supersedes data", () => {
  it("names catalog models that are weaker and keep the role's vision input", () => {
    for (const model of MODEL_CATALOG) {
      for (const id of model.supersedes ?? []) {
        const old = MODEL_CATALOG.find((entry) => entry.id === id);
        expect(old, `${model.id} supersedes unknown ${id}`).toBeDefined();
        expect(old!.quality).toBeLessThan(model.quality);
        if (old!.vision) expect(model.vision).toBe(true);
      }
    }
  });
});

describe("catalogModelFor", () => {
  it("reads a tag and setup's context copy of it", () => {
    expect(catalogModelFor("qwen3:8b")?.id).toBe("qwen3:8b");
    expect(catalogModelFor("lares-qwen3-vl-8b:32k")?.id).toBe("qwen3-vl:8b");
    expect(catalogModelFor("llama3.1:8b")).toBeUndefined();
  });
});

describe("suggestModel", () => {
  it("suggests the newer generation that fits, with the old model as current", () => {
    const result = suggestModel(mac(32, "M3 Pro"), "lares-qwen3-8b:32k");
    expect(result).toMatchObject({
      kind: "newer",
      current: { id: "qwen3:8b" },
      key: expect.stringMatching(/^qwen3:8b>/),
    });
    expect(result!.suggested.model.supersedes).toContain("qwen3:8b");
  });

  it("stays quiet when the model in use is current, unknown, or the upgrade does not fit", () => {
    expect(suggestModel(mac(64, "M3 Max"), "qwen3.6:27b")).toBeUndefined();
    expect(suggestModel(mac(32, "M3 Pro"), "llama3.1:8b")).toBeUndefined();
    // 8 GB cannot hold the newer 9B family member.
    expect(suggestModel(cpuOnly(8), "qwen3:4b")?.suggested.model.id).toBe("qwen3.5:4b");
    expect(suggestModel(cpuOnly(8), "qwen3:8b")?.kind).not.toBe("newer");
  });

  it("does not trade away vision for a stronger text-only model", () => {
    const result = suggestModel(mac(64, "M3 Max"), "qwen3-vl:8b");
    expect(result?.suggested.model.vision).toBe(true);
  });

  it("suggests a smaller model when the one in use does not fit this machine", () => {
    const result = suggestModel(cpuOnly(16), "qwen3:32b");
    expect(result?.kind).toBe("tooBig");
    expect(result!.suggested.speed).toMatch(/good|fast/);
  });
});
