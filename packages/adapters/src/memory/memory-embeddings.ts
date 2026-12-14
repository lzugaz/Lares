import { createHash } from "node:crypto";
import { deadlineSignal } from "@lares/core";
import { bestEffort, getLogger } from "@lares/logging";
import {
  assertAllowedOpenAiCompatibleUrl,
  loopbackOnHost,
  servedLocally,
} from "../models/endpoints/openai-compatible-url.js";
import { localBaseUrl } from "../runtime/pi/models/pi-local-provider.js";
import { LOCAL_PROVIDER_ID, localModelsApiKey } from "../runtime/pi/models/pi-local-provider-id.js";
import type { MemoryEntry } from "./memory-index.js";
import { entryKey, newerFirst, rankByWords } from "./memory-index.js";

/** Small (about 270 MB) embedding model asked of the local server, which may not have it pulled. */
const DEFAULT_EMBEDDING_MODEL = "nomic-embed-text";

/** The whole meaning search for a turn: a slower answer is dropped for the word ranking. */
const MEANING_DEADLINE_MS = 1_200;
/** After a failure the server is not asked again for this long; longer when it lacks the model. */
const COOLDOWN_MS = 30_000;
const MISSING_MODEL_COOLDOWN_MS = 10 * 60_000;
const BATCH = 32;
/** Entries the meaning ranking keeps; the rest only add noise to the fusion. */
const MEANING_TOP = 20;
/** Reciprocal rank fusion constant (Cormack et al., 2009). */
const RRF_K = 60;
const MAX_LIVE_VECTORS = 10_000;

type Scored<T> = Array<{ item: T; score: number }>;

export type MemoryEmbedder = {
  /** Names the endpoint and model, so vectors and failures are never shared across servers. */
  id: string;
  model: string;
  embed(texts: string[], signal: AbortSignal): Promise<Float32Array[]>;
};

/** Vectors kept by content hash, so an entry is embedded once per model, not once per turn. */
export type VectorCache = {
  read(model: string, hashes: string[]): Promise<Map<string, Float32Array>>;
  write(model: string, vectors: Map<string, Float32Array>): Promise<void>;
};

/**
 * Items ranked by closeness in meaning to the text, best first; undefined when the search is
 * unavailable. `deadlineMs` replaces the short default for work that may embed many items.
 */
export type MeaningRanker = <T>(
  items: readonly T[],
  textOf: (item: T) => string,
  text: string,
  options?: { signal?: AbortSignal; deadlineMs?: number },
) => Promise<Scored<T> | undefined>;

/** The prefixes some embedding models are trained with for queries and for the texts searched. */
function instructions(model: string): { query: string; document: string } {
  if (model.startsWith("nomic-embed-text"))
    return { query: "search_query: ", document: "search_document: " };
  if (model.startsWith("embeddinggemma"))
    return { query: "task: search result | query: ", document: "title: none | text: " };
  if (model.startsWith("mxbai-embed"))
    return { query: "Represent this sentence for searching relevant passages: ", document: "" };
  return { query: "", document: "" };
}

function normalize(vector: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(vector);
  let norm = 0;
  for (const value of out) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return out.map((value) => value / norm);
}

class EmbeddingModelMissing extends Error {}

/** An embedding server speaking the OpenAI `/embeddings` protocol, as Ollama does under `/v1`. */
export function openAiCompatibleEmbedder(input: {
  baseUrl: string;
  model: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
}): MemoryEmbedder {
  const url = `${input.baseUrl.replace(/\/+$/, "")}/embeddings`;
  const send = input.fetch ?? fetch;
  return {
    id: `${url}\0${input.model}`,
    model: input.model,
    async embed(texts, signal) {
      const response = await send(url, {
        method: "POST",
        signal,
        headers: {
          "content-type": "application/json",
          ...(input.apiKey ? { authorization: `Bearer ${input.apiKey}` } : {}),
          ...input.headers,
        },
        body: JSON.stringify({ model: input.model, input: texts }),
      });
      if (response.status === 404 || (!response.ok && /not found/i.test(await response.text())))
        throw new EmbeddingModelMissing(`embedding model ${input.model} is not on the server`);
      if (!response.ok) throw new Error(`embeddings request failed with ${response.status}`);
      const body = (await response.json()) as {
        data?: Array<{ index?: number; embedding?: number[] }>;
      };
      const rows = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      if (rows.length !== texts.length || rows.some((row) => !Array.isArray(row.embedding)))
        throw new Error("embeddings response did not match the request");
      return rows.map((row) => normalize(row.embedding!));
    },
  };
}

/**
 * The embedder for a run on the operator's own model server, over the run's own connection, or
 * undefined when the model runs anywhere else. It asks for the default embedding model; a server
 * without it fails the search, which then falls back to word ranking.
 */
export function memoryEmbedderFor(
  model: {
    provider: string;
    baseUrl?: string;
    apiKey?: string;
    headers?: Record<string, string>;
    allowPrivateEndpoint?: boolean;
  },
  env: NodeJS.ProcessEnv = process.env,
): MemoryEmbedder | undefined {
  if (!servedLocally(model)) return undefined;
  try {
    const local = model.provider === LOCAL_PROVIDER_ID;
    const base = loopbackOnHost(
      assertAllowedOpenAiCompatibleUrl(local ? localBaseUrl() : (model.baseUrl ?? ""), {
        allowPrivate: local || model.allowPrivateEndpoint === true,
      }),
    );
    return openAiCompatibleEmbedder({
      baseUrl: base.href,
      model: DEFAULT_EMBEDDING_MODEL,
      apiKey: local ? localModelsApiKey(env) : model.apiKey,
      headers: model.headers,
    });
  } catch (error) {
    getLogger().warn("memory embeddings not available for this model connection", { error });
    return undefined;
  }
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);

// Vectors this process has seen, so a turn rarely reads the cache store; and servers that
// failed lately, so a down server costs one failed request per cooldown, not one per turn.
const live = new Map<string, Float32Array>();
const downUntil = new Map<string, number>();

function remember(key: string, vector: Float32Array) {
  live.delete(key);
  live.set(key, vector);
  if (live.size > MAX_LIVE_VECTORS) live.delete(live.keys().next().value!);
}

/**
 * Ranks entries by meaning: the entries and the text are embedded (entries only once, from the
 * cache after that) and ordered by cosine similarity. Any failure or a missed deadline gives
 * undefined, and vectors already computed are kept for the next turn.
 */
export function createMeaningRanker(input: {
  embedder: MemoryEmbedder;
  cache?: VectorCache;
  now?: () => number;
}): MeaningRanker {
  const { embedder, cache } = input;
  const now = input.now ?? Date.now;
  const prefixes = instructions(embedder.model);
  return async (items, textOf, text, options) => {
    if (!items.length || !text.trim() || now() < (downUntil.get(embedder.id) ?? 0))
      return undefined;
    const signal = deadlineSignal(options?.deadlineMs ?? MEANING_DEADLINE_MS, options?.signal);
    try {
      const documents = items.map((item) => {
        const prompt = prefixes.document + textOf(item);
        return { item, key: `${embedder.id}\0${hashOf(prompt)}`, hash: hashOf(prompt), prompt };
      });
      const unseen = documents.filter(({ key }) => !live.has(key));
      if (cache && unseen.length) {
        const stored = await bestEffort(
          "read cached memory vectors",
          cache.read(
            embedder.model,
            unseen.map(({ hash }) => hash),
          ),
        );
        for (const { key, hash } of unseen) {
          const vector = stored?.get(hash);
          if (vector) remember(key, vector);
        }
      }
      // The query and the missing entries are embedded together; each batch is saved as it
      // returns, so a timeout loses no finished work.
      const missing = new Map(
        documents.filter(({ key }) => !live.has(key)).map((document) => [document.key, document]),
      );
      const pending = [...missing.values()];
      const embedMissing = async () => {
        for (let start = 0; start < pending.length; start += BATCH) {
          const batch = pending.slice(start, start + BATCH);
          const vectors = await embedder.embed(
            batch.map(({ prompt }) => prompt),
            signal,
          );
          const fresh = new Map<string, Float32Array>();
          batch.forEach(({ key, hash }, index) => {
            remember(key, vectors[index]!);
            fresh.set(hash, vectors[index]!);
          });
          if (cache) await bestEffort("save memory vectors", cache.write(embedder.model, fresh));
        }
      };
      const [[query]] = await Promise.all([
        embedder.embed([prefixes.query + text], signal),
        embedMissing(),
      ]);
      return documents
        .map(({ item, key }) => {
          const vector = live.get(key)!;
          let score = 0;
          for (let i = 0; i < query!.length; i += 1) score += query![i]! * (vector[i] ?? 0);
          return { item, score };
        })
        .sort((a, b) => b.score - a.score)
        .slice(0, MEANING_TOP);
    } catch (error) {
      // A long search that ran out of time saved what it embedded, and may be asked again at once.
      if (error instanceof EmbeddingModelMissing)
        downUntil.set(embedder.id, now() + MISSING_MODEL_COOLDOWN_MS);
      else if (options?.deadlineMs === undefined || !signal.aborted)
        downUntil.set(embedder.id, now() + COOLDOWN_MS);
      getLogger().warn("memory meaning search unavailable", { error });
      return undefined;
    }
  };
}

/** Reciprocal rank fusion: an item ranked well by any list ranks well, by several better. */
export function fuseRankings<T>(
  lists: Array<Scored<T>>,
  keyOf: (item: T) => string,
  tieBreak: (left: T, right: T) => number = () => 0,
): Scored<T> {
  const fused = new Map<string, { item: T; score: number }>();
  for (const list of lists)
    list.forEach(({ item }, rank) => {
      const key = keyOf(item);
      const current = fused.get(key) ?? { item, score: 0 };
      current.score += 1 / (RRF_K + rank + 1);
      fused.set(key, current);
    });
  return [...fused.values()].sort((a, b) => b.score - a.score || tieBreak(a.item, b.item));
}

/** Word ranking, fused with the ranking by meaning when there is one; the word ranking alone otherwise. */
export async function rankHybrid<T>(input: {
  items: readonly T[];
  textOf: (item: T) => string;
  keyOf: (item: T) => string;
  query: { text: string; context?: string };
  meaning?: MeaningRanker;
  options?: { signal?: AbortSignal; deadlineMs?: number };
  tieBreak?: (left: T, right: T) => number;
}): Promise<Scored<T>> {
  const { items, textOf, keyOf, query, tieBreak } = input;
  const words = rankByWords(items, textOf, query, tieBreak);
  const byMeaning = await input.meaning?.(items, textOf, query.text, input.options);
  return byMeaning?.length ? fuseRankings([words, byMeaning], keyOf, tieBreak) : words;
}

/** Memory entries ranked for a turn, by shared words and, when there is one, by meaning. */
export async function rankForTurn(
  entries: readonly MemoryEntry[],
  query: { text: string; context?: string },
  meaning?: MeaningRanker,
  signal?: AbortSignal,
): Promise<Array<{ entry: MemoryEntry; score: number }>> {
  const ranked = await rankHybrid({
    items: entries,
    textOf: (entry) => `${entry.heading.replace(/^#+\s*/, "")} ${entry.text}`.trim(),
    keyOf: entryKey,
    query,
    meaning,
    options: { signal },
    tieBreak: newerFirst,
  });
  return ranked.map(({ item, score }) => ({ entry: item, score }));
}
