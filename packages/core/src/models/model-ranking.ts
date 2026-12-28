import type { ModelPick } from "@lares/contracts";

/** What is known about one connected model without calling anything. */
export type BestCandidate = {
  provider: string;
  modelId: string;
  credentialId: string;
  /** Served on this computer or network. */
  local: boolean;
  images: boolean;
  reasoning: boolean;
  /** Catalog price per million output tokens; absent for a model the catalog does not price. */
  outputCost?: number;
  /** The person set this model up as a connection's own. */
  preferred: boolean;
};

/** Facts about a request, all at hand before any model is called. */
export type BestRequest = {
  text: string;
  /** Someone typed this turn; scheduled, triggered and relayed work is not an easy question. */
  fromPerson: boolean;
  files: boolean;
  thinkingLevel?: string | null;
};

const QUICK_CHARS = 280;
const QUICK_LINES = 4;

export function requestDifficulty(request: BestRequest): "quick" | "hard" {
  const { text, fromPerson, files, thinkingLevel } = request;
  return !fromPerson ||
    files ||
    text.length > QUICK_CHARS ||
    text.split("\n").length > QUICK_LINES ||
    text.includes("```") ||
    ["high", "xhigh", "max"].includes(thinkingLevel ?? "")
    ? "hard"
    : "quick";
}

/** Output prices per million tokens that separate small, strong and premium-priced models. */
const LIGHT_MAX_COST = 6;
const STRONG_MIN_COST = 10;
const PREMIUM_COST = 100;

type Tier = "light" | "standard" | "strong" | "premium";

/** A model the catalog cannot place (unpriced, custom or new) sits in the middle. */
export function modelTier(model: Pick<BestCandidate, "outputCost" | "reasoning">): Tier {
  const cost = model.outputCost;
  if (!cost) return "standard";
  if (cost > PREMIUM_COST) return "premium";
  if (cost <= LIGHT_MAX_COST) return "light";
  return model.reasoning && cost >= STRONG_MIN_COST ? "strong" : "standard";
}

const ORDER: Record<"quick" | "hard", readonly Tier[]> = {
  quick: ["light", "standard", "strong", "premium"],
  hard: ["strong", "standard", "light", "premium"],
};

function ranked<C extends BestCandidate>(candidates: readonly C[], need: "quick" | "hard") {
  return [...candidates].sort((left, right) => {
    const tier = modelTier(left);
    const byTier = ORDER[need].indexOf(tier) - ORDER[need].indexOf(modelTier(right));
    if (byTier) return byTier;
    // Seeing keeps screen and picture tools working.
    if (left.images !== right.images) return left.images ? -1 : 1;
    // The most capable small model, and the cheapest of the strong ones for an easy request.
    const cost = (right.outputCost ?? 0) - (left.outputCost ?? 0);
    const byCost = need === "quick" && tier !== "light" ? -cost : cost;
    return byCost || Number(right.preferred) - Number(left.preferred);
  });
}

/** How long a provider's prompt cache is worth keeping a conversation on its model. */
export const KEEP_MODEL_MS = 10 * 60_000;
const BEST_FALLBACKS = 5;

export function chooseBestModel<C extends BestCandidate>(
  candidates: readonly C[],
  input: {
    need: "quick" | "hard";
    pictures: boolean;
    /** The model that wrote this chat's last reply. */
    previous?: { provider: string; modelId: string; at: Date };
    /** The person's own model underneath is local, so nothing may leave for a cloud one. */
    localOnly?: boolean;
    now: Date;
  },
): { model: C; pick: ModelPick; fallbacks: C[] } | undefined {
  const { need, pictures, previous, now } = input;
  // Connected cloud models run alone: replies never move between them and a local one.
  const cloud = input.localOnly ? [] : candidates.filter((model) => !model.local);
  const side = cloud.length ? cloud : candidates.filter((model) => model.local);
  const usable = pictures ? side.filter((model) => model.images) : side;
  const local = !cloud.length;
  // Local models stay on the one set up, since swapping loads another into memory.
  const order = local
    ? [...usable].sort((left, right) => Number(right.preferred) - Number(left.preferred))
    : ranked(usable, need);
  const [fresh] = order;
  if (!fresh) return undefined;
  const last = order.find(
    (model) => model.provider === previous?.provider && model.modelId === previous.modelId,
  );
  const keep =
    last &&
    previous &&
    (local ||
      (now.getTime() - previous.at.getTime() < KEEP_MODEL_MS &&
        modelTier(last) !== "premium" &&
        (need === "quick" || modelTier(last) === modelTier(fresh))));
  const model = keep ? last : fresh;
  const changed = model.provider !== fresh.provider || model.modelId !== fresh.modelId;
  // Another account is the likeliest to still answer when this one reaches its limit.
  const fallbacks = order
    .filter((other) => other !== model && modelTier(other) !== "premium")
    .sort(
      (left, right) =>
        Number(left.credentialId === model.credentialId) -
        Number(right.credentialId === model.credentialId),
    )
    .slice(0, BEST_FALLBACKS);
  return { model, pick: pictures ? "picture" : changed ? "kept" : need, fallbacks };
}
