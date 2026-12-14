import { MIN_AGENT_QUALITY, MODEL_CATALOG } from "./catalog.js";
import type { RecommendOptions } from "./recommend.js";
import { recommendModels } from "./recommend.js";
import type { CatalogModel, Hardware, ModelFit, Placement } from "./types.js";

/** A superseding model must beat the one in use by at least this much quality to be worth a swap. */
export const MIN_UPGRADE_QUALITY_GAIN = 4;
/** ...and must generate at least this share of the current model's speed (and a usable speed). */
const MIN_UPGRADE_SPEED_SHARE = 0.5;

/** The speed ratings that feel fine for chat; "slow" and below are a wait on every reply. */
const usable = (fit: ModelFit) => fit.speed === "good" || fit.speed === "fast";

const PLACEMENT_RANK: Record<Placement, number> = { cpu: 0, hybrid: 1, gpu: 2 };

type SuggestionKind =
  /** A newer or stronger model of the same role fits at a similar or acceptable speed. */
  | "newer"
  /** The model in use is too big for this machine (does not fit, or generates too slowly). */
  | "tooBig";

interface ModelSuggestion {
  kind: SuggestionKind;
  current: CatalogModel;
  suggested: ModelFit;
  /** Identifies the pair, so dismissing one suggestion leaves others alone. */
  key: string;
}

export function suggestionKey(currentId: string, suggestedId: string): string {
  return `${currentId}>${suggestedId}`;
}

const slug = (id: string) => id.replace(/[:/]/g, "-");

/**
 * The catalog model behind an Ollama model name: the tag itself, or setup's context copy of it
 * (`lares-qwen3-8b:32k`). Undefined for models the catalog does not describe.
 */
export function catalogModelFor(name: string): CatalogModel | undefined {
  const exact = MODEL_CATALOG.find((model) => model.id === name);
  if (exact) return exact;
  const copy = /^lares-(.+):\d+k$/.exec(name);
  return copy ? MODEL_CATALOG.find((model) => slug(model.id) === copy[1]) : undefined;
}

/**
 * At most one suggestion for the model in use, from catalog data only. A model that is too big
 * for this machine is the problem to fix first, so it wins over a newer one. Nothing is suggested
 * for a model the catalog does not know.
 */
export function suggestModel(
  hardware: Hardware,
  currentName: string,
  options: RecommendOptions = {},
): ModelSuggestion | undefined {
  const current = catalogModelFor(currentName);
  if (!current) return undefined;
  const { fits } = recommendModels(hardware, options);
  const currentFit = fits.find((fit) => fit.model.id === current.id);
  const others = fits.filter(
    (fit) =>
      fit.model.id !== current.id &&
      fit.model.quality >= MIN_AGENT_QUALITY &&
      // Keep what the model could do: someone who sends screenshots keeps vision.
      (!current.vision || fit.model.vision) &&
      usable(fit),
  );
  const best = (list: ModelFit[]) =>
    list.sort(
      (a, b) =>
        b.model.quality - a.model.quality ||
        b.estimatedTokensPerSecond - a.estimatedTokensPerSecond,
    )[0];
  const suggestion = (kind: SuggestionKind, suggested: ModelFit | undefined) =>
    suggested
      ? { kind, current, suggested, key: suggestionKey(current.id, suggested.model.id) }
      : undefined;

  if (!currentFit || !usable(currentFit)) {
    return suggestion(
      "tooBig",
      best(
        others.filter(
          (fit) =>
            !currentFit || fit.estimatedTokensPerSecond > currentFit.estimatedTokensPerSecond,
        ),
      ),
    );
  }
  return suggestion(
    "newer",
    best(
      others.filter(
        (fit) =>
          fit.model.supersedes?.includes(current.id) &&
          fit.model.quality >= current.quality + MIN_UPGRADE_QUALITY_GAIN &&
          fit.estimatedTokensPerSecond >=
            currentFit.estimatedTokensPerSecond * MIN_UPGRADE_SPEED_SHARE &&
          PLACEMENT_RANK[fit.placement] >= PLACEMENT_RANK[currentFit.placement],
      ),
    ),
  );
}
