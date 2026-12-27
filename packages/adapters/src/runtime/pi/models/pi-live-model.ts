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

/** `claude-opus-5-5` or `claude-haiku-4-5-20251001`, as its line and a comparable version. */
function claudeVersion(id: string): { line: string; version: number; name: string } | undefined {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (!match) return undefined;
  const [, line, major, minor] = match as unknown as [string, string, string, string?];
  return {
    line,
    version: Number(major) * 100 + Number(minor ?? 0),
    name: `Claude ${line[0]!.toUpperCase()}${line.slice(1)} ${major}${minor ? `.${minor}` : ""}`,
  };
}

/**
 * Claude request rules (adaptive thinking, sampling, effort) change between versions, so a new
 * version takes the card of the closest earlier one in its line.
 * A line with no card borrows only the newest card's request rules.
 */
function claudeSibling(
  siblings: readonly Model<Api>[],
  id: string,
): { card: Model<Api>; sameFamily: boolean; name: string } | undefined {
  const wanted = claudeVersion(id);
  if (!wanted) return undefined;
  const cards = siblings
    .flatMap((card) => {
      const parsed = claudeVersion(card.id);
      return parsed ? [{ card, ...parsed }] : [];
    })
    .sort((a, b) => b.version - a.version || b.card.id.localeCompare(a.card.id, "en"));
  const line = cards.filter((entry) => entry.line === wanted.line);
  const match = line.length ? line.find((entry) => entry.version <= wanted.version) : cards[0];
  return match && { card: match.card, sameFamily: line.length > 0, name: wanted.name };
}

/**
 * A deterministic fallback shared by listing and execution; never changes provider or host.
 * `sameFamily` is true only when the limits came from a matching card: a date/alias variant,
 * or an earlier version of the same Claude line.
 */
export function resolveLiveModelSibling(
  models: Models,
  provider: string,
  id: string,
): { model: Model<Api>; sameFamily: boolean } | undefined {
  if (!isChatModelId(id)) return undefined;
  const listed = models.getProvider?.(provider)?.getModels() ?? [];
  const claude = listed.length > 0 && listed.every((model) => model.api === "anthropic-messages");
  const siblings = claude
    ? listed
    : listed.filter((model) =>
        ["openai-completions", "openai-responses", "openai-codex-responses"].includes(model.api),
      );
  const urls = new Set(siblings.map((model) => model.baseUrl));
  if (urls.size !== 1 || siblings.length === 0) return undefined;
  const url = new URL(siblings[0]!.baseUrl);
  if (url.protocol !== "https:" || url.username || url.password || /[{}]/.test(url.href))
    return undefined;
  if (claude) {
    const match = claudeSibling(siblings, id);
    return match && inheritedModel(match.card, id, match.sameFamily, match.name);
  }
  const prefixLength = (other: string) => {
    let n = 0;
    while (n < id.length && id[n] === other[n]) n++;
    return n;
  };
  const sibling = [...siblings].sort((a, b) => prefixLength(b.id) - prefixLength(a.id))[0]!;
  // Only a date/alias variant proves the same family and its capabilities.
  const family = (value: string) => value.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{4,8}|latest)$/, "");
  return inheritedModel(sibling, id, family(id) === family(sibling.id));
}

function inheritedModel(
  sibling: Model<Api>,
  id: string,
  sameFamily: boolean,
  name = id,
): { model: Model<Api>; sameFamily: boolean } {
  return {
    sameFamily,
    model: {
      ...sibling,
      id,
      name,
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

/** A deterministic fallback shared by listing and execution; never changes provider or host. */
export function liveModelSibling(
  models: Models,
  provider: string,
  id: string,
): Model<Api> | undefined {
  return resolveLiveModelSibling(models, provider, id)?.model;
}
