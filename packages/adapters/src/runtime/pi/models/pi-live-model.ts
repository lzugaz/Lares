import type { Api, Model, Models } from "@earendil-works/pi-ai";
import { DEFAULT_MODEL_CONTEXT_WINDOW } from "@lares/contracts";
import { REASONING_MODEL_MAX_TOKENS } from "../pi-runtime-limits.js";

/** Models endpoints often mix chat models with tools and media endpoints. */
export function isChatModelId(id: string): boolean {
  return (
    /^[\x21-\x7e]{1,1024}$/.test(id) &&
    !/(embed|(?:^|[-/_])tts(?:[-/_]|$)|whisper|transcrib|audio|realtime|dall-e|gpt-image|imagen|moderation|rerank|stable-diffusion|\bflux\b|image|text-to-speech|speech-to-text|\bsora\b|\bveo\b|video|\bocr\b|davinci|babbage|turbo-instruct|computer-use)/i.test(
      id,
    )
  );
}

/**
 * The account catalog's image answer replaces whatever modalities were guessed.
 * An absent answer leaves them alone, including the text-only cross-family fallback.
 */
export function withLiveImageInput(
  model: Model<Api>,
  supportsImages: boolean | undefined,
): Model<Api> {
  if (supportsImages === undefined) return model;
  const input: Model<Api>["input"] = supportsImages ? ["text", "image"] : ["text"];
  if (
    model.input.length === input.length &&
    input.every((modality, index) => model.input[index] === modality)
  ) {
    return model;
  }
  return { ...model, input };
}

/** A model the catalog does not list runs with the image input and thinking saved for it. */
export function withModelCapabilities(
  model: Model<Api>,
  settings: { acceptsImages?: boolean; reasoning?: boolean },
): Model<Api> {
  const withImages = withLiveImageInput(model, settings.acceptsImages);
  if (settings.reasoning === undefined || settings.reasoning === withImages.reasoning)
    return withImages;
  return { ...withImages, reasoning: settings.reasoning };
}

/** A model id without its release date, then without its version numbers. */
const dateless = (id: string) => id.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{4,8}|latest)$/, "");
const versionless = (id: string) => dateless(id).replace(/\d+(?:[.-]\d+)*/g, "#");

/** How many leading characters two ids share. */
function sharedPrefix(left: string, right: string): number {
  let n = 0;
  while (n < left.length && left[n] === right[n]) n++;
  return n;
}

/**
 * A deterministic fallback shared by listing and execution; never changes provider or host.
 * Another version of a listed line takes its nearest card's limits and protocol (the newest one
 * not above it, else the oldest), so `sameFamily` is true for it and for a date or alias variant.
 */
export function resolveLiveModelSibling(
  models: Models,
  provider: string,
  id: string,
): { model: Model<Api>; sameFamily: boolean } | undefined {
  if (!isChatModelId(id)) return undefined;
  const listed = models.getProvider?.(provider)?.getModels() ?? [];
  const byVersion = (a: string, b: string) =>
    dateless(a).localeCompare(dateless(b), "en", { numeric: true });
  const line = listed
    .filter((model) => versionless(model.id) === versionless(id))
    .sort((a, b) => byVersion(a.id, b.id));
  const family =
    listed.find((model) => dateless(model.id) === dateless(id)) ??
    line.findLast((model) => byVersion(model.id, id) <= 0) ??
    line[0];
  const sibling = family ?? closestModel(listed, id);
  if (!sibling || !usableBaseUrl(sibling.baseUrl)) return undefined;
  const sameFamily = family !== undefined;
  return {
    sameFamily,
    model: {
      ...sibling,
      id,
      name: id,
      reasoning: sameFamily && sibling.reasoning,
      input: sameFamily ? [...sibling.input] : ["text"],
      // An unrelated sibling's limits say nothing about this model's.
      contextWindow: sameFamily ? sibling.contextWindow : DEFAULT_MODEL_CONTEXT_WINDOW,
      maxTokens: sameFamily
        ? sibling.maxTokens
        : Math.min(sibling.maxTokens, REASONING_MODEL_MAX_TOKENS),
    },
  };
}

/**
 * For an id of no listed line, only the protocol matters. A provider with one address has one
 * answer. A gateway with several takes the maker's prefix ("claude-"), else its OpenAI address.
 */
function closestModel(listed: readonly Model<Api>[], id: string): Model<Api> | undefined {
  const closest = (candidates: readonly Model<Api>[]) =>
    [...candidates].sort((a, b) => sharedPrefix(id, b.id) - sharedPrefix(id, a.id))[0];
  const oneAddress = (candidates: readonly Model<Api>[]) =>
    new Set(candidates.map((model) => model.baseUrl)).size === 1;
  if (oneAddress(listed)) return closest(listed);
  const best = closest(listed);
  if (best && /[-/]/.test(id.slice(0, sharedPrefix(id, best.id)))) return best;
  const openAi = listed.filter((model) => model.api.startsWith("openai-"));
  return oneAddress(openAi) ? closest(openAi) : undefined;
}

/** A registry address a key may be sent to. Azure fills its own in from the connection. */
function usableBaseUrl(baseUrl: string): boolean {
  if (/[{}]/.test(baseUrl) || !URL.canParse(baseUrl)) return false;
  const url = new URL(baseUrl);
  return url.protocol === "https:" && !url.username && !url.password;
}

/** A deterministic fallback shared by listing and execution; never changes provider or host. */
export function liveModelSibling(
  models: Models,
  provider: string,
  id: string,
): Model<Api> | undefined {
  return resolveLiveModelSibling(models, provider, id)?.model;
}
