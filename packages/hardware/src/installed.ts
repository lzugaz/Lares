import { MIN_AGENT_QUALITY, MODEL_CATALOG } from "./catalog.js";
import type { RecommendOptions } from "./recommend.js";
import { fitModels } from "./recommend.js";
import { MIN_CHAT_TOKENS_PER_SECOND } from "./speed-check.js";
import type { CatalogModel, InstalledModel, ModelFit, Recommendation } from "./types.js";

/**
 * An installed model is used instead of a download when its quality is at least this share of the
 * recommended model's. Below it the installed one is clearly weaker (a 4B next to a 30B), so
 * downloading the recommended model is worth the wait.
 */
export const INSTALLED_MIN_QUALITY_SHARE = 0.75;

const KIB = 1024;
/** Assumed for a model Ollama does not describe: agent prompts need 32k, which is also the most tried for an unknown model. */
const DEFAULT_MAX_CONTEXT = 32_768;
/** About 4-bit weights: gigabytes per billion parameters, used when Ollama gives no count. */
const BYTES_PER_PARAM = 0.6e9;

/** Not offered as chat models: embedding models cannot chat, and `lares-` copies are our own. */
export function isChatModel(name: string): boolean {
  const lower = name.toLowerCase();
  return !lower.includes("embed") && !lower.startsWith("lares-");
}

function parameterCount(model: InstalledModel): number | undefined {
  const match = /^([\d.]+)\s*([KMBT])/i.exec(model.parameterSize ?? "");
  if (match?.[1] && match[2]) {
    const scale = { K: 1e-6, M: 1e-3, B: 1, T: 1e3 }[
      match[2].toUpperCase() as "K" | "M" | "B" | "T"
    ];
    const count = Number(match[1]) * scale;
    if (count > 0) return count;
  }
  return model.sizeBytes ? model.sizeBytes / BYTES_PER_PARAM : undefined;
}

/**
 * Quality of the largest catalog model that is no bigger than this one, so an unknown model is
 * ranked by its size class alone.
 */
function estimatedQuality(paramsB: number): number {
  let best: CatalogModel | undefined;
  for (const model of MODEL_CATALOG) {
    if (model.totalParamsB <= paramsB && (!best || model.totalParamsB > best.totalParamsB)) {
      best = model;
    }
  }
  return best?.quality ?? 0;
}

/** Describes a model the catalog does not know well enough to size and rank it. */
function describeUnknown(model: InstalledModel): CatalogModel | undefined {
  const paramsB = parameterCount(model);
  if (!model.sizeBytes || !paramsB) return undefined;
  return {
    id: model.name,
    label: model.name.replace(/:latest$/, ""),
    totalParamsB: paramsB,
    activeParamsB: paramsB,
    sizeBytes: model.sizeBytes,
    maxContext: model.contextLength ?? DEFAULT_MAX_CONTEXT,
    // Grows with size, within the range of the catalog's grouped-query-attention models.
    kvBytesPerToken: Math.min(256, Math.max(96, 16 * paramsB)) * KIB,
    tools: true,
    vision: false,
    reasoning: false,
    quality: estimatedQuality(paramsB),
  };
}

interface InstalledPlan {
  /** Installed models outside the catalog that fit this machine, as fits. */
  extraFits: ModelFit[];
  /** Installed models outside the catalog that are too big for this machine's memory. */
  tooBig: CatalogModel[];
  /** The installed model to use instead of a download, when the rule below picks one. */
  preferred?: ModelFit;
}

/**
 * Decides what to do with the models Ollama already has.
 *
 * Models outside the catalog are sized from what Ollama reports and fitted like catalog models;
 * those that do not fit are returned as `tooBig` and never recommended. `preferred` is the best
 * installed model that fits, is good enough for agent work and generates at a usable speed,
 * provided its quality is at least INSTALLED_MIN_QUALITY_SHARE of the recommended model's.
 * Installed catalog models win over unknown ones, which only count when no catalog model
 * qualifies.
 */
export function planInstalled(
  recommendation: Recommendation,
  installed: readonly InstalledModel[],
  options: RecommendOptions = {},
): InstalledPlan {
  const catalogIds = new Set(MODEL_CATALOG.map((model) => model.id));
  const names = new Set(installed.map((model) => model.name));
  const unknown = installed
    .filter((model) => isChatModel(model.name) && !catalogIds.has(model.name))
    .flatMap((model) => {
      const described = describeUnknown(model);
      return described ? [described] : [];
    });
  const { fits: extraFits, tooBig } = fitModels(recommendation.hardware, unknown, options);

  const usable = (fit: ModelFit) =>
    fit.model.quality >= MIN_AGENT_QUALITY &&
    fit.estimatedTokensPerSecond >= MIN_CHAT_TOKENS_PER_SECOND;
  const byQuality = (a: ModelFit, b: ModelFit) => b.model.quality - a.model.quality;
  const known = recommendation.fits.filter((fit) => names.has(fit.model.id) && usable(fit));
  const candidates = known.length > 0 ? known : extraFits.filter(usable);
  const best = candidates.sort(byQuality)[0];
  const target = recommendation.recommended;
  const preferred =
    best && (!target || best.model.quality >= target.model.quality * INSTALLED_MIN_QUALITY_SHARE)
      ? best
      : undefined;
  return { extraFits: extraFits.sort(byQuality), tooBig, ...(preferred ? { preferred } : {}) };
}
