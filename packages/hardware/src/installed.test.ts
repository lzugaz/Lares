import { describe, expect, it } from "vitest";
import { isChatModel, planInstalled } from "./installed.js";
import { recommendModels } from "./recommend.js";
import type { Hardware, InstalledModel } from "./types.js";
import { GIB } from "./types.js";

function machine(ramGb: number, vramGb = 24): Hardware {
  return {
    platform: "linux",
    arch: "x64",
    cpuModel: "Test CPU",
    cpuCores: 16,
    totalRamBytes: ramGb * GIB,
    gpus: [
      {
        vendor: "nvidia",
        name: "Test GPU",
        vramBytes: vramGb * GIB,
        unifiedMemory: false,
        accelerated: true,
      },
    ],
    notes: [],
  };
}

const llama: InstalledModel = { name: "llama3.1:8b", sizeBytes: 4.9e9, parameterSize: "8.0B" };

function plan(installed: InstalledModel[], hardware = machine(32)) {
  return planInstalled(recommendModels(hardware), installed);
}

describe("isChatModel", () => {
  it("skips embedding models and our own context copies", () => {
    expect(isChatModel("nomic-embed-text:latest")).toBe(false);
    expect(isChatModel("lares-qwen3-8b:32k")).toBe(false);
    expect(isChatModel("mistral:latest")).toBe(true);
  });
});

describe("planInstalled", () => {
  it("prefers an installed catalog model that is close to the recommended one", () => {
    const result = plan([{ name: "qwen3:14b", sizeBytes: 9.3e9 }]);
    expect(result.preferred?.model.id).toBe("qwen3:14b");
  });

  it("downloads the recommended model when the installed one is much weaker", () => {
    expect(plan([{ name: "qwen3:4b", sizeBytes: 2.5e9 }]).preferred).toBeUndefined();
  });

  it("prefers nothing when nothing is installed", () => {
    expect(plan([]).preferred).toBeUndefined();
  });

  it("lists a model outside the catalog with its size and uses it when it fits", () => {
    const result = plan(
      [llama, { name: "nomic-embed-text:latest", sizeBytes: 2.7e8 }],
      machine(16, 8),
    );
    expect(result.extraFits.map((fit) => fit.model.id)).toEqual(["llama3.1:8b"]);
    expect(result.extraFits[0]?.model.sizeBytes).toBe(4.9e9);
    expect(result.preferred?.model.id).toBe("llama3.1:8b");
  });

  it("keeps an installed catalog model ahead of an unknown one", () => {
    const result = plan([llama, { name: "qwen3:14b", sizeBytes: 9.3e9 }]);
    expect(result.preferred?.model.id).toBe("qwen3:14b");
  });

  it("marks an unknown model as too big and never prefers it", () => {
    const huge: InstalledModel = { name: "llama3.1:70b", sizeBytes: 40e9, parameterSize: "70.6B" };
    const result = plan([huge], machine(16));
    expect(result.tooBig.map((model) => model.id)).toEqual(["llama3.1:70b"]);
    expect(result.extraFits).toEqual([]);
    expect(result.preferred).toBeUndefined();
  });

  it("does not recommend an unknown model too small for agent work", () => {
    const tiny: InstalledModel = { name: "smollm:360m", sizeBytes: 2e8, parameterSize: "360M" };
    expect(plan([tiny]).preferred).toBeUndefined();
  });

  it("treats a model whose context is too short as too big", () => {
    const short = { ...llama, contextLength: 4096 };
    expect(plan([short], machine(16, 8)).tooBig.map((model) => model.id)).toEqual(["llama3.1:8b"]);
  });
});
