import { describe, expect, it } from "vitest";
import { appleSiliconGpu } from "./detect.js";
import { recommendModels } from "./recommend.js";
import type { Gpu, Hardware } from "./types.js";
import { GIB } from "./types.js";

function machine(ramGb: number, gpus: Gpu[] = []): Hardware {
  return {
    platform: "linux",
    arch: "x64",
    cpuModel: "Test CPU",
    cpuCores: 16,
    totalRamBytes: ramGb * GIB,
    gpus,
    notes: [],
  };
}

function nvidia(vramGb: number): Gpu {
  return {
    vendor: "nvidia",
    name: `Test GPU ${vramGb}GB`,
    vramBytes: vramGb * GIB,
    unifiedMemory: false,
    accelerated: true,
  };
}

const mac = (ramGb: number, chip: string) =>
  machine(ramGb, [appleSiliconGpu(`Apple ${chip}`, ramGb * GIB)]);

describe("recommendModels on common machines", () => {
  it("runs Qwen3.5 4B on a 8 GB CPU laptop, whose small cache leaves room even without the 8-bit one", () => {
    for (const kvCacheType of ["f16", "q8_0"] as const) {
      const result = recommendModels(machine(8), { kvCacheType });
      expect(result.recommended).toMatchObject({ placement: "cpu", model: { id: "qwen3.5:4b" } });
      expect(result.recommended!.speed).toBe("good");
    }
  });

  it("runs an 8B model on a 16 GB CPU laptop and does not recommend a 14B that would crawl", () => {
    const result = recommendModels(machine(16));
    expect(result.recommended!.model.id).toBe("qwen3:8b");
    expect(result.recommended!.speed).toBe("good");
    const dense14 = result.fits.find((fit) => fit.model.id === "qwen3:14b");
    expect(dense14?.speed).toBe("slow");
    expect(result.fits.every((fit) => fit.requiredBytes <= 12.5 * GIB)).toBe(true);
  });

  it("keeps a 16 GB M-series Mac inside what the GPU may wire, and the 8-bit cache buys context", () => {
    const hardware = mac(16, "M2");
    const f16 = recommendModels(hardware).recommended!;
    const q8 = recommendModels(hardware, { kvCacheType: "q8_0" }).recommended!;
    expect(f16.model.id).toBe("qwen3.5:9b");
    expect(q8.model.id).toBe("qwen3.5:9b");
    expect(q8.contextWindow).toBeGreaterThan(f16.contextWindow);
    // gpt-oss 20B needs more than 16 GB machines can give it alongside the OS and the server.
    expect(
      recommendModels(hardware, { kvCacheType: "q8_0" }).fits.map((f) => f.model.id),
    ).not.toContain("gpt-oss:20b");
  });

  it("uses a mixture-of-experts model on a 24 GB Mac", () => {
    const result = recommendModels(mac(24, "M3 Pro"));
    expect(result.recommended).toMatchObject({ placement: "gpu", model: { id: "gpt-oss:20b" } });
    expect(result.recommended!.model.activeParamsB).toBeLessThan(5);
  });

  it("recommends a dense 27B and offers a 35B mixture-of-experts model as the fast pick on a 36 GB Mac", () => {
    const result = recommendModels(mac(36, "M3 Max"));
    expect(result.recommended?.model.id).toBe("qwen3.6:27b");
    expect(result.fast?.model.id).toBe("qwen3.6:35b");
    expect(result.recommended!.requiredBytes).toBeLessThanOrEqual(36 * 0.66 * GIB);
  });

  it("runs a 27B model fully on a 24 GB GPU with 64 GB RAM and offers a faster 30B mixture-of-experts one", () => {
    const result = recommendModels(machine(64, [nvidia(24)]));
    expect(result.recommended).toMatchObject({ placement: "gpu", model: { id: "qwen3.6:27b" } });
    expect(result.fast?.model.activeParamsB).toBeLessThan(5);
  });

  it("never recommends a model whose weights and cache exceed the free memory", () => {
    for (const ram of [8, 12, 16, 24, 32]) {
      const result = recommendModels(machine(ram), { kvCacheType: "q8_0" });
      for (const fit of result.fits) {
        expect(fit.requiredBytes).toBeLessThanOrEqual((ram - 3.5) * GIB);
      }
    }
  });
});

describe("recommendModels", () => {
  it("recommends a mid-size model that fits fully on a 12 GB GPU", () => {
    const result = recommendModels(machine(32, [nvidia(12)]));
    expect(result.recommended).toMatchObject({ placement: "gpu", model: { id: "qwen3.5:9b" } });
    expect(result.recommended!.contextWindow).toBe(65_536);
    // Larger models still fit split across GPU and RAM, as the best-quality option.
    expect(result.best!.placement).toBe("hybrid");
    expect(result.fast!.model.id).toBe("gemma4:e4b");
    expect(result.warnings).toEqual([]);
  });

  it("uses large mixture-of-experts models on a 24 GB GPU", () => {
    const result = recommendModels(machine(64, [nvidia(24)]));
    expect(result.recommended!.placement).toBe("gpu");
    expect(result.recommended!.model.quality).toBeGreaterThanOrEqual(58);
    expect(result.fits.every((fit) => fit.requiredBytes <= 24 * GIB + 58 * GIB)).toBe(true);
  });

  it("adds the memory of several GPUs", () => {
    const one = recommendModels(machine(128, [nvidia(24)]));
    const two = recommendModels(machine(128, [nvidia(24), nvidia(24)]));
    expect(two.best!.model.quality).toBeGreaterThan(one.best!.model.quality);
  });

  it("keeps Apple Silicon models inside the GPU's share of unified memory", () => {
    const hardware = machine(16, [appleSiliconGpu("Apple M2", 16 * GIB)]);
    const result = recommendModels(hardware);
    expect(result.fits.length).toBeGreaterThan(0);
    for (const fit of result.fits) {
      expect(fit.placement).toBe("gpu");
      expect(fit.requiredBytes).toBeLessThanOrEqual(16 * 0.66 * GIB);
    }
  });

  it("prefers mixture-of-experts models on a CPU-only machine and warns", () => {
    const result = recommendModels(machine(64));
    expect(result.recommended!.placement).toBe("cpu");
    expect(result.recommended!.model.activeParamsB).toBeLessThan(6);
    expect(result.warnings.join(" ")).toMatch(/No supported GPU/);
  });

  it("warns when only very small models fit and when nothing fits", () => {
    const tiny = recommendModels(machine(7), { kvCacheType: "q8_0" });
    expect(tiny.recommended?.model.id).toBe("qwen3:1.7b");
    expect(tiny.warnings.join(" ")).toMatch(/Only very small models/);

    const none = recommendModels(machine(4));
    expect(none.recommended).toBeUndefined();
    expect(none.warnings.join(" ")).toMatch(/No model/);
  });

  it("gives a model the largest context that keeps it where the 32k window runs", () => {
    const roomy = recommendModels(machine(64, [nvidia(24)]), { kvCacheType: "q8_0" });
    expect(roomy.fits.find((fit) => fit.model.id === "qwen3.5:9b")?.contextWindow).toBe(131_072);
    // 32k fits on the GPU here but 64k would spill into system RAM, so it stays at 32k.
    const tight = recommendModels(machine(32, [nvidia(9)]));
    const fit = tight.fits.find((item) => item.model.id === "qwen3.5:9b");
    expect(fit).toMatchObject({ placement: "gpu", contextWindow: 32_768 });
  });

  it("drops to a 16k context before giving up on a model", () => {
    const result = recommendModels(machine(32, [nvidia(10)]), { reserveRamBytes: 32 * GIB });
    const qwen8 = result.fits.find((fit) => fit.model.id === "qwen3:8b");
    expect(qwen8?.contextWindow).toBe(16_384);
  });

  it("offers a vision model when one fits", () => {
    const result = recommendModels(machine(32, [nvidia(16)]));
    expect(result.vision?.model.vision).toBe(true);
  });
});
