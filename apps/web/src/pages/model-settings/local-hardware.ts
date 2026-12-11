import type { LocalHardware } from "@rakazo/contracts";
import type { recommendModels } from "@rakazo/hardware/recommend";

type HardwareInput = Parameters<typeof recommendModels>[0];
export type ModelFit = ReturnType<typeof recommendModels>["fits"][number];

const GIB = 1024 ** 3;

export const MEMORY_CHOICES = [8, 16, 24, 32, 48, 64, 96, 128, 192] as const;
export const GPU_MEMORY_CHOICES = [4, 6, 8, 10, 12, 16, 20, 24, 32, 48, 80] as const;
export type GraphicsKind = "apple" | "nvidia" | "amd" | "none";

/** What the person says about their machine when the server cannot see it. */
export type DescribedMachine = { memoryGb: number; graphics: GraphicsKind; gpuMemoryGb: number };

export const DEFAULT_MACHINE: DescribedMachine = { memoryGb: 16, graphics: "none", gpuMemoryGb: 8 };

export function describedHardware({
  memoryGb,
  graphics,
  gpuMemoryGb,
}: DescribedMachine): LocalHardware {
  const base = {
    platform: graphics === "apple" ? "darwin" : "linux",
    arch: graphics === "apple" ? "arm64" : "x64",
    cpuModel: "",
    cpuCores: 8,
    totalRamBytes: memoryGb * GIB,
    notes: [],
  };
  if (graphics === "apple") {
    const share = memoryGb <= 36 ? 0.66 : 0.75;
    return {
      ...base,
      gpus: [
        {
          vendor: "apple",
          name: "Apple Silicon",
          vramBytes: memoryGb * share * GIB,
          unifiedMemory: true,
          accelerated: true,
        },
      ],
    };
  }
  if (graphics === "none") return { ...base, gpus: [] };
  return {
    ...base,
    gpus: [
      {
        vendor: graphics,
        name: graphics === "nvidia" ? "NVIDIA" : "AMD",
        vramBytes: gpuMemoryGb * GIB,
        unifiedMemory: false,
        accelerated: true,
      },
    ],
  };
}

export function toRecommendInput(hardware: LocalHardware): HardwareInput {
  return { ...hardware, platform: hardware.platform as HardwareInput["platform"] };
}

export function gigabytes(bytes: number): number {
  return Math.round(bytes / GIB);
}

/** "12 GB" in the reader's language; one decimal for download sizes. */
export function formatGigabytes(gigabytes: number, locale: string, fractionDigits = 0): string {
  return new Intl.NumberFormat(locale || "en", {
    style: "unit",
    unit: "gigabyte",
    maximumFractionDigits: fractionDigits,
    minimumFractionDigits: fractionDigits,
  }).format(gigabytes);
}

export function downloadGigabytes(bytes: number, locale: string): string {
  return formatGigabytes(bytes / GIB, locale, 1);
}

/** The first graphics card that speeds models up, or undefined. */
export function usableGpu(hardware: LocalHardware) {
  return hardware.gpus.find((gpu) => gpu.accelerated);
}
