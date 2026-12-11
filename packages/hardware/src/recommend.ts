import { MIN_AGENT_QUALITY, MODEL_CATALOG } from "./catalog.js";
import { MIN_CHAT_TOKENS_PER_SECOND } from "./speed-check.js";
import type {
  CatalogModel,
  Gpu,
  Hardware,
  KvCacheType,
  ModelFit,
  Placement,
  Recommendation,
  SpeedRating,
} from "./types.js";
import { GIB } from "./types.js";

export interface RecommendOptions {
  catalog?: readonly CatalogModel[];
  /**
   * Context windows to try, largest first. A bot's instructions and tool list alone take about
   * 25k tokens, so 32k is the smallest that leaves room to work; 16k is a last resort. Windows
   * above MIN_AGENT_CONTEXT are used only when they keep the placement the 32k window gets.
   */
  contextWindows?: readonly number[];
  /** RAM kept free for the OS and the rest of the stack (database, API, bot computers). */
  reserveRamBytes?: number;
  /**
   * How the engine stores the context cache. Only the app's own engine is known to use q8_0; an
   * engine the person runs themselves keeps Ollama's f16 default unless told otherwise.
   */
  kvCacheType?: KvCacheType;
}

const DEFAULT_CONTEXT_WINDOWS = [131_072, 65_536, 32_768, 16_384] as const;
/** Windows above this must not push the model into slower memory than this one does. */
const MIN_AGENT_CONTEXT = 32_768;
/** The OS (about 2 GB on a laptop) plus the Lares server and its database (about 1.5 GB). */
export const DEFAULT_RESERVE_RAM = 3.5 * GIB;
/** Compute buffers and the Metal/CUDA context on top of weights and KV cache. */
const RUNTIME_OVERHEAD = { accelerated: 0.75 * GIB, cpu: 0.5 * GIB } as const;
/** q8_0 stores 34 bytes per 32 values instead of 64: about half of f16. */
const KV_CACHE_FACTOR: Record<KvCacheType, number> = { f16: 1, q8_0: 17 / 32 };
/** Leave this share of GPU memory free for the desktop and other apps. */
const GPU_HEADROOM = 0.9;
/** A partly offloaded model needs at least this share of itself on the GPU to be worth it. */
const MIN_GPU_SHARE_FOR_HYBRID = 0.5;

const BANDWIDTH_GBPS = {
  discreteGpu: 400,
  // Dual-channel laptop DDR5 and LPDDR5 reach 80-120 GB/s, older DDR4 about 45; this sits between.
  cpu: 70,
} as const;

export function recommendModels(
  hardware: Hardware,
  options: RecommendOptions = {},
): Recommendation {
  const catalog = options.catalog ?? MODEL_CATALOG;
  const contextWindows = options.contextWindows ?? DEFAULT_CONTEXT_WINDOWS;
  const reserve = options.reserveRamBytes ?? DEFAULT_RESERVE_RAM;
  const kvCacheType = options.kvCacheType ?? "f16";
  const budget = memoryBudget(hardware, reserve);
  const warnings: string[] = [];

  const fits = catalog
    .filter((model) => model.tools)
    .map((model) => fitModel(model, budget, contextWindows, kvCacheType))
    .filter((fit): fit is ModelFit => fit !== undefined)
    .sort((a, b) => b.model.quality - a.model.quality);

  const agentFits = fits.filter((fit) => fit.model.quality >= MIN_AGENT_QUALITY);
  const candidates = agentFits.length > 0 ? agentFits : fits;
  const chatSpeed = candidates.filter((fit) => atLeast(fit.speed, "good"));
  const usable =
    chatSpeed.length > 0 ? chatSpeed : candidates.filter((fit) => fit.speed !== "very slow");
  const pool = usable.length > 0 ? usable : fits;

  // Agents send long prompts, and prompt reading slows sharply for the part of a model in system
  // RAM, so a model that fits fully on the GPU wins the recommendation over a larger split one.
  const best = pool[0];
  const recommended =
    pool.find((fit) => fit.placement !== "hybrid" && atLeast(fit.speed, "good")) ??
    pool.find((fit) => atLeast(fit.speed, "good")) ??
    best;
  const fast = recommended
    ? pool.find(
        (fit) =>
          fit.speed === "fast" &&
          fit.placement !== "hybrid" &&
          fit.estimatedTokensPerSecond >= recommended.estimatedTokensPerSecond * 1.5,
      )
    : undefined;
  const vision =
    pool.find((fit) => fit.model.vision && fit.placement !== "hybrid") ??
    pool.find((fit) => fit.model.vision);

  if (fits.length === 0) {
    warnings.push(
      "No model in the catalog fits this machine's free memory. Close other apps or use a cloud model.",
    );
  } else if (agentFits.length === 0) {
    warnings.push(
      "Only very small models fit. They can chat, but they often get tool calls and multi-step work wrong.",
    );
  }
  if (budget.accelerator === undefined) {
    warnings.push(
      "No supported GPU found, so models run on the CPU. Mixture-of-experts models are the fastest choice here.",
    );
  }

  return { hardware, recommended, fast, best, vision, fits, warnings };
}

/**
 * Fits for exactly these models, whatever the catalog says, plus the ones that do not fit this
 * machine at all.
 */
export function fitModels(
  hardware: Hardware,
  models: readonly CatalogModel[],
  options: RecommendOptions = {},
): { fits: ModelFit[]; tooBig: CatalogModel[] } {
  const budget = memoryBudget(hardware, options.reserveRamBytes ?? DEFAULT_RESERVE_RAM);
  const contextWindows = options.contextWindows ?? DEFAULT_CONTEXT_WINDOWS;
  const fits: ModelFit[] = [];
  const tooBig: CatalogModel[] = [];
  for (const model of models) {
    const fit = fitModel(model, budget, contextWindows, options.kvCacheType ?? "f16");
    if (fit) fits.push(fit);
    else tooBig.push(model);
  }
  return { fits, tooBig };
}

interface MemoryBudget {
  /** GPU memory usable for models, or undefined without a supported GPU. */
  accelerator?: { bytes: number; unified: boolean; bandwidthGbps: number };
  ramBytes: number;
}

function memoryBudget(hardware: Hardware, reserve: number): MemoryBudget {
  const ramBytes = Math.max(0, hardware.totalRamBytes - reserve);
  const accelerated = hardware.gpus.filter((gpu) => gpu.accelerated);
  if (accelerated.length === 0) return { ramBytes };

  const apple = accelerated.find((gpu) => gpu.unifiedMemory);
  if (apple) {
    return {
      accelerator: {
        bytes: Math.min(apple.vramBytes, ramBytes),
        unified: true,
        bandwidthGbps: appleBandwidth(apple),
      },
      ramBytes: 0,
    };
  }
  // Ollama splits a model across several GPUs, so their memory adds up.
  const vram = accelerated.reduce((sum, gpu) => sum + gpu.vramBytes, 0);
  return {
    accelerator: {
      bytes: vram * GPU_HEADROOM,
      unified: false,
      bandwidthGbps: BANDWIDTH_GBPS.discreteGpu,
    },
    ramBytes,
  };
}

/** Rough memory bandwidth per Apple chip tier, which bounds token generation speed. */
function appleBandwidth(gpu: Gpu): number {
  const name = gpu.name.toLowerCase();
  if (name.includes("ultra")) return 800;
  if (name.includes("max")) return 400;
  if (name.includes("pro")) return 200;
  return 100;
}

function fitModel(
  model: CatalogModel,
  budget: MemoryBudget,
  contextWindows: readonly number[],
  kvCacheType: KvCacheType,
): ModelFit | undefined {
  const overhead = budget.accelerator ? RUNTIME_OVERHEAD.accelerated : RUNTIME_OVERHEAD.cpu;
  const requiredAt = (contextWindow: number) =>
    model.sizeBytes +
    model.kvBytesPerToken * KV_CACHE_FACTOR[kvCacheType] * contextWindow +
    overhead;
  const basePlacement =
    MIN_AGENT_CONTEXT <= model.maxContext
      ? place(requiredAt(MIN_AGENT_CONTEXT), budget)
      : undefined;
  for (const contextWindow of contextWindows) {
    if (contextWindow > model.maxContext) continue;
    const requiredBytes = requiredAt(contextWindow);
    const placement = place(requiredBytes, budget);
    if (!placement) continue;
    if (contextWindow > MIN_AGENT_CONTEXT && placement !== basePlacement) continue;
    const tokensPerSecond = estimateSpeed(model, requiredBytes, placement, budget);
    return {
      model,
      placement,
      contextWindow,
      requiredBytes,
      estimatedTokensPerSecond: Math.round(tokensPerSecond),
      speed: rateSpeed(tokensPerSecond),
    };
  }
  return undefined;
}

function place(requiredBytes: number, budget: MemoryBudget): Placement | undefined {
  const gpu = budget.accelerator;
  if (gpu && requiredBytes <= gpu.bytes) return "gpu";
  if (gpu && !gpu.unified) {
    const onGpu = gpu.bytes / requiredBytes;
    if (onGpu >= MIN_GPU_SHARE_FOR_HYBRID && requiredBytes <= gpu.bytes + budget.ramBytes) {
      return "hybrid";
    }
  }
  if (!gpu && requiredBytes <= budget.ramBytes) return "cpu";
  return undefined;
}

/**
 * Token generation reads every active weight once per token, so speed is about memory
 * bandwidth divided by the bytes of active weights.
 */
function estimateSpeed(
  model: CatalogModel,
  requiredBytes: number,
  placement: Placement,
  budget: MemoryBudget,
): number {
  const bytesPerParam = model.sizeBytes / (model.totalParamsB * 1e9);
  const activeBytes = model.activeParamsB * 1e9 * bytesPerParam;
  const gpuBandwidth = budget.accelerator?.bandwidthGbps ?? BANDWIDTH_GBPS.cpu;
  const efficiency = 0.6;
  if (placement === "cpu") return (BANDWIDTH_GBPS.cpu * 1e9 * efficiency) / activeBytes;
  if (placement === "gpu") return (gpuBandwidth * 1e9 * efficiency) / activeBytes;
  const gpuShare = Math.min(1, (budget.accelerator?.bytes ?? 0) / requiredBytes);
  const secondsPerToken =
    (activeBytes * gpuShare) / (gpuBandwidth * 1e9 * efficiency) +
    (activeBytes * (1 - gpuShare)) / (BANDWIDTH_GBPS.cpu * 1e9 * efficiency);
  return 1 / secondsPerToken;
}

const SPEED_ORDER: readonly SpeedRating[] = ["very slow", "slow", "good", "fast"];

function rateSpeed(tokensPerSecond: number): SpeedRating {
  if (tokensPerSecond >= 25) return "fast";
  if (tokensPerSecond >= MIN_CHAT_TOKENS_PER_SECOND) return "good";
  if (tokensPerSecond >= 4) return "slow";
  return "very slow";
}

function atLeast(speed: SpeedRating, floor: SpeedRating): boolean {
  return SPEED_ORDER.indexOf(speed) >= SPEED_ORDER.indexOf(floor);
}
