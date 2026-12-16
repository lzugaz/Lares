import type { AdapterContext } from "@lares/adapter-kit";
import { estimateTextTokens } from "@lares/adapters/context-selection";
import type { MemoryEntry } from "@lares/adapters/memory-index";
import { entryKey, newerFirst, rankMemoryEntries } from "@lares/adapters/memory-index";
import { candidates, decideRelevant, selectTurnMemory } from "@lares/adapters/memory-selection";
import type { DecisionCall, RecordingDecisions } from "../clients/decisions.js";
import type { Ollama } from "../clients/ollama.js";
import { rerank } from "../clients/reranker.js";
import { MODEL_SELECTION_FORMAT, modelSelectionPrompt } from "../prompts/selection.prompt.js";
import type { BuiltCorpus } from "./corpus.js";
import type { DecisionCache, DecisionFamily } from "./decision-cache.js";
import { requestHash } from "./decision-cache.js";
import type { EmbeddingIndex } from "./embeddings.js";
import { dot } from "./embeddings.js";
import type { RelevanceAnswer } from "./probabilities.js";
import {
  decideProbabilities,
  fuseWithProbability,
  pNeeded,
  RRF_K,
  relevanceRequest,
  rerankByProbability,
} from "./probabilities.js";

export const CONDITIONS = [
  "full",
  "recency",
  "bm25",
  "embed",
  "hybrid",
  "hybrid-ce",
  "hybrid-llm",
  "bm25-laya",
  "bm25-laya-prob",
  "hybrid-laya",
  "hybrid-laya-prob",
  "bm25-laya-fuse",
  "hybrid-laya-fuse",
  "shipped",
  "shipped-laya",
] as const;
export type Condition = (typeof CONDITIONS)[number];

/** What each condition needs running beside the runner. */
export const NEEDS: Record<Condition, Array<"embed" | "rerank" | "chat" | "decisions">> = {
  full: [],
  recency: [],
  bm25: [],
  embed: ["embed"],
  hybrid: ["embed"],
  "hybrid-ce": ["embed", "rerank"],
  "hybrid-llm": ["embed", "chat"],
  "bm25-laya": ["decisions"],
  "bm25-laya-prob": ["decisions"],
  "hybrid-laya": ["embed", "decisions"],
  "hybrid-laya-prob": ["embed", "decisions"],
  "bm25-laya-fuse": ["decisions"],
  "hybrid-laya-fuse": ["embed", "decisions"],
  shipped: [],
  "shipped-laya": ["decisions"],
};

export type SelectorDeps = {
  ollama: Ollama;
  embeddings?: EmbeddingIndex;
  rerankerUrl?: string;
  decisions?: RecordingDecisions;
  /** Decision calls of the `-prob` conditions: the study's own deadline, not the product's. */
  probe?: RecordingDecisions;
  /** Deadline of the `-prob` conditions' calls (the product's own is 1500 ms). */
  decisionDeadlineMs: number;
  /**
   * Shares one `-prob`/`-fuse` call per item and family (never the product conditions). Set with
   * the cache and the id of the item being run; absent, every condition makes its own call.
   */
  shared?: { cache: DecisionCache; itemId: string };
  chatModel: string;
  numCtx: number;
  seed: number;
  think: boolean;
  context: AdapterContext;
};

/**
 * A selector's answer: entries best first. `final` means the list is already the selection (it
 * is not cut to K or the token budget), as for full memory and the shipped function.
 */
export type Ranked = { entries: MemoryEntry[]; final?: boolean; info?: Record<string, unknown> };
type Scored = Array<{ entry: MemoryEntry; score: number }>;

function bm25(corpus: BuiltCorpus, query: string): Scored {
  return rankMemoryEntries(corpus.entries, { text: query });
}

async function dense(corpus: BuiltCorpus, query: string, deps: SelectorDeps): Promise<Scored> {
  const index = deps.embeddings!;
  const vectors = await index.documents(
    corpus.entries.map((entry) => entry.text),
    deps.context.signal,
  );
  const q = await index.query(query, deps.context.signal);
  return corpus.entries
    .map((entry, i) => ({ entry, score: dot(q, vectors[i]!) }))
    .sort((a, b) => b.score - a.score || newerFirst(a.entry, b.entry));
}

/** Lexical and embedding rankings fused by reciprocal rank. */
async function hybrid(corpus: BuiltCorpus, query: string, deps: SelectorDeps): Promise<Scored> {
  const fused = new Map<string, { entry: MemoryEntry; score: number }>();
  const add = (list: Scored) =>
    list.forEach(({ entry }, rank) => {
      const key = entryKey(entry);
      const current = fused.get(key) ?? { entry, score: 0 };
      current.score += 1 / (RRF_K + rank + 1);
      fused.set(key, current);
    });
  add(bm25(corpus, query));
  add(await dense(corpus, query, deps));
  return [...fused.values()].sort((a, b) => b.score - a.score || newerFirst(a.entry, b.entry));
}

/** The product's candidate pool: the 12 best-ranked entries, topped up with the newest. */
function pool(ranked: Scored, corpus: BuiltCorpus): Scored {
  return candidates(ranked, corpus.entries);
}

async function withLaya(
  ranked: Scored,
  corpus: BuiltCorpus,
  query: string,
  deps: SelectorDeps,
): Promise<Ranked> {
  const weighed = pool(ranked, corpus);
  const relevant = await decideRelevant(
    deps.decisions!,
    weighed,
    { text: query },
    deps.context,
    (t) => t,
  );
  const calls = deps.decisions!.take();
  return {
    entries: relevant ?? ranked.map(({ entry }) => entry),
    info: {
      pool: weighed.length,
      ...poolInfo(weighed, corpus),
      fallback: relevant === undefined,
      decisionCalls: calls,
    },
  };
}

/** The pool in the order the engine's questions `e0, e1, ...` were asked, so answers join exactly. */
function poolInfo(weighed: Scored, corpus: BuiltCorpus) {
  const items = weighed.map(({ entry }) => corpus.itemOf(entry));
  return { poolIds: items.map((item) => item.id), poolSources: items.map((item) => item.sources) };
}

/**
 * The same pool, re-ranked by Laya's P(needed) whatever its route or abstain flag (`combine` is
 * `rerankByProbability`, or `fuseWithProbability` for the `-fuse` conditions). The rest of the
 * base ranking follows the pool. A call that failed leaves the base order.
 */
async function withLayaProbabilities(
  ranked: Scored,
  corpus: BuiltCorpus,
  query: string,
  deps: SelectorDeps,
  family: DecisionFamily,
  combine: typeof rerankByProbability = rerankByProbability,
): Promise<Ranked> {
  const weighed = pool(ranked, corpus);
  const { shared } = deps;
  const hash =
    shared && weighed.length
      ? requestHash(relevanceRequest(weighed, { text: query }), deps.decisionDeadlineMs)
      : undefined;
  const hit = shared && hash ? shared.cache.get(shared.itemId, family, hash) : undefined;
  let answers: Array<RelevanceAnswer | undefined> | undefined;
  let calls: DecisionCall[];
  if (hit) {
    answers = hit.answers;
    calls = hit.calls;
  } else {
    answers = await decideProbabilities(
      deps.probe!,
      weighed,
      { text: query },
      deps.context,
      deps.decisionDeadlineMs,
    );
    calls = deps.probe!.take();
    if (shared && hash && answers)
      shared.cache.set(shared.itemId, family, hash, { answers, calls });
  }
  const order = combine(
    weighed.map(({ entry }) => entry),
    answers?.map(pNeeded) ?? [],
  );
  const inPool = new Set(order.map(entryKey));
  return {
    entries: [
      ...order,
      ...ranked.map(({ entry }) => entry).filter((entry) => !inPool.has(entryKey(entry))),
    ],
    info: {
      pool: weighed.length,
      ...poolInfo(weighed, corpus),
      fallback: answers === undefined,
      deadlineMs: deps.decisionDeadlineMs,
      decisionCalls: calls,
      // The call was made by the sibling condition; the analysis counts it once (there).
      ...(hit && { decisionShared: true }),
    },
  };
}

async function withModel(
  ranked: Scored,
  corpus: BuiltCorpus,
  query: string,
  deps: SelectorDeps,
): Promise<Ranked> {
  const weighed = pool(ranked, corpus).map(({ entry }) => entry);
  const reply = await deps.ollama.chat({
    model: deps.chatModel,
    messages: [
      {
        role: "user",
        content: modelSelectionPrompt(
          query,
          weighed.map((entry) => entry.text),
        ),
      },
    ],
    numCtx: deps.numCtx,
    seed: deps.seed,
    think: deps.think,
    format: MODEL_SELECTION_FORMAT,
    maxTokens: 200,
    signal: deps.context.signal,
  });
  const needed = parseNeeded(reply.text, weighed.length);
  return {
    entries: needed ? weighed.filter((_, index) => needed.has(index + 1)) : weighed,
    info: {
      pool: weighed.length,
      fallback: !needed,
      reply: reply.text.slice(0, 300),
      modelMs: reply.totalMs,
    },
  };
}

/** Note numbers from `{"needed": [...]}`, or undefined when the reply is not that shape. */
export function parseNeeded(text: string, count: number): Set<number> | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as { needed?: unknown };
    if (!Array.isArray(parsed.needed)) return undefined;
    return new Set(
      parsed.needed.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= count),
    );
  } catch {
    return undefined;
  }
}

async function shipped(
  corpus: BuiltCorpus,
  query: string,
  deps: SelectorDeps,
  laya: boolean,
): Promise<Ranked> {
  const { documents, indexed } = await selectTurnMemory({
    documents: corpus.documents,
    query: { text: query },
    servedLocally: true,
    ...(laya ? { decisions: deps.decisions! } : {}),
    context: deps.context,
  });
  const shown = new Set(
    documents.flatMap((d) =>
      d.content.split("\n").map((line) => `${d.scope}\0${d.path}\0${line.trim()}`),
    ),
  );
  const calls = laya ? deps.decisions!.take() : [];
  return {
    entries: corpus.entries.filter((e) => shown.has(`${e.scope}\0${e.path}\0${e.text}`)),
    final: true,
    info: {
      indexed,
      ...(laya ? { decisionCalls: calls, fallback: indexed && !calls.some((c) => c.ok) } : {}),
    },
  };
}

export async function runSelector(
  condition: Condition,
  corpus: BuiltCorpus,
  query: string,
  deps: SelectorDeps,
): Promise<Ranked> {
  const entries = (list: Scored) => list.map(({ entry }) => entry);
  switch (condition) {
    case "full":
      return { entries: corpus.entries, final: true };
    case "recency":
      return { entries: [...corpus.entries].sort(newerFirst) };
    case "bm25":
      return { entries: entries(bm25(corpus, query)) };
    case "embed":
      return { entries: entries(await dense(corpus, query, deps)) };
    case "hybrid":
      return { entries: entries(await hybrid(corpus, query, deps)) };
    case "hybrid-ce": {
      const weighed = entries(pool(await hybrid(corpus, query, deps), corpus));
      const scores = await rerank(
        deps.rerankerUrl!,
        query,
        weighed.map((e) => e.text),
        deps.context.signal,
      );
      const order = weighed
        .map((entry, i) => ({ entry, score: scores[i]! }))
        .sort((a, b) => b.score - a.score);
      return { entries: entries(order), info: { pool: weighed.length } };
    }
    case "hybrid-llm":
      return withModel(await hybrid(corpus, query, deps), corpus, query, deps);
    case "bm25-laya":
      return withLaya(bm25(corpus, query), corpus, query, deps);
    case "bm25-laya-prob":
      return withLayaProbabilities(bm25(corpus, query), corpus, query, deps, "bm25");
    case "hybrid-laya":
      return withLaya(await hybrid(corpus, query, deps), corpus, query, deps);
    case "hybrid-laya-prob":
      return withLayaProbabilities(
        await hybrid(corpus, query, deps),
        corpus,
        query,
        deps,
        "hybrid",
      );
    case "bm25-laya-fuse":
      return withLayaProbabilities(
        bm25(corpus, query),
        corpus,
        query,
        deps,
        "bm25",
        fuseWithProbability,
      );
    case "hybrid-laya-fuse":
      return withLayaProbabilities(
        await hybrid(corpus, query, deps),
        corpus,
        query,
        deps,
        "hybrid",
        fuseWithProbability,
      );
    case "shipped":
      return shipped(corpus, query, deps, false);
    case "shipped-laya":
      return shipped(corpus, query, deps, true);
  }
}

/**
 * The same cut for every ranked selector: the first K entries, skipping any that would pass the
 * token budget, as the product's own `take` does with bytes.
 */
export function pack(ranked: MemoryEntry[], k: number, budgetTokens: number): MemoryEntry[] {
  const chosen: MemoryEntry[] = [];
  let used = 0;
  for (const entry of ranked) {
    if (chosen.length >= k) break;
    const tokens = estimateTextTokens(entry.text) + 1;
    if (used + tokens > budgetTokens) continue;
    chosen.push(entry);
    used += tokens;
  }
  return chosen;
}
