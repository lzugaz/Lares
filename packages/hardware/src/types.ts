export const GIB = 1024 ** 3;

export type GpuVendor = "nvidia" | "amd" | "apple" | "intel" | "unknown";

export interface Gpu {
  vendor: GpuVendor;
  name: string;
  /** Memory the GPU can use for a model. For Apple Silicon this is the share of unified memory macOS lets the GPU wire. */
  vramBytes: number;
  /** True when the GPU shares system memory (Apple Silicon). */
  unifiedMemory: boolean;
  /** False for GPUs Ollama cannot use well (Intel), which are reported but not counted. */
  accelerated: boolean;
}

export interface Hardware {
  platform: NodeJS.Platform;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalRamBytes: number;
  gpus: Gpu[];
  /** How each GPU was found, or why detection fell back, for --verbose output and bug reports. */
  notes: string[];
}

/** How Ollama stores the context's key/value cache; q8_0 needs flash attention. */
export type KvCacheType = "f16" | "q8_0";

export interface CatalogModel {
  /** Ollama library tag, e.g. "qwen3:8b". */
  id: string;
  label: string;
  totalParamsB: number;
  /** Parameters read per token. Equal to totalParamsB except for mixture-of-experts models. */
  activeParamsB: number;
  /** Size of the download for `id`, which is roughly what loads into memory. */
  sizeBytes: number;
  maxContext: number;
  /** fp16 KV cache bytes per token of context. */
  kvBytesPerToken: number;
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
  /** Relative quality for agent work (tool use, following instructions), 0-100. */
  quality: number;
  /**
   * Catalog ids this model replaces: older generations or weaker models of the same role (same
   * input kinds, same job). Only these pairs ever produce an upgrade suggestion.
   */
  supersedes?: readonly string[];
}

/** A model Ollama already has, as `/api/tags` describes it. */
export interface InstalledModel {
  /** Ollama tag, e.g. "llama3.1:8b". */
  name: string;
  sizeBytes?: number;
  /** Ollama's own text, e.g. "8.0B". */
  parameterSize?: string;
  quantization?: string;
  /** Longest context the model supports, when known. */
  contextLength?: number;
}

export type Placement = "gpu" | "hybrid" | "cpu";
export type SpeedRating = "fast" | "good" | "slow" | "very slow";

export interface ModelFit {
  model: CatalogModel;
  placement: Placement;
  contextWindow: number;
  requiredBytes: number;
  /** Rough generation speed estimate in tokens per second. */
  estimatedTokensPerSecond: number;
  speed: SpeedRating;
}

export interface Recommendation {
  hardware: Hardware;
  /** Best balance of quality and speed. Undefined when nothing fits. */
  recommended?: ModelFit;
  /** Fastest pick that is still useful. */
  fast?: ModelFit;
  /** Highest quality that runs at a usable speed. */
  best?: ModelFit;
  /** Best model that accepts images (needed for screenshot computer tools). */
  vision?: ModelFit;
  /** Every catalog model that fits, best first. */
  fits: ModelFit[];
  warnings: string[];
}
