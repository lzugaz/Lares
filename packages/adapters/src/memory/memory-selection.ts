import type { AdapterContext, FastDecisionProvider } from "@lares/adapter-kit";
import { byteLength, deadlineSignal, sliceWellFormed, withAbort } from "@lares/core";
import { getLogger } from "@lares/logging";
import type { MemoryPromptDocument } from "./memory-context.prompt.js";
import { agentMemoryMaxBytes } from "./memory-context.prompt.js";
import type { MeaningRanker } from "./memory-embeddings.js";
import { rankForTurn } from "./memory-embeddings.js";
import type { MemoryEntry } from "./memory-index.js";
import { documentsWithEntries, entryKey, memoryEntries, newerFirst } from "./memory-index.js";
import { MEMORY_RELEVANCE_VERSION, memoryRelevanceQuestion } from "./memory-relevance.prompt.js";

/**
 * Memory a model on the operator's own hardware reads whole: about a thousand tokens, one full
 * bot memory at the default cap. Past it the turn sees the entries it needs.
 */
export const LOCAL_MEMORY_BYTES = 4096;
/** Entries a local model is shown for what the turn is about, beside the always-shown ones. */
const RELEVANT_ENTRIES = 8;
/** The newest entries are shown on every turn: they are most often what the chat is about. */
const RECENT_ENTRIES = 3;
/** Entries the decision engine weighs: one question each, answered in one batched pass. */
const DECISION_CANDIDATES = 12;
/** The engine answers in one pass; a slower answer is dropped for the word ranking. */
const MEMORY_DECISION_DEADLINE_MS = 1_500;
const DECISION_TEXT_CHARS = 2_000;

type TurnMemoryQuery = { text: string; context?: string };

/** The memory a turn shows, and whether entries were left out for recall_memory to find. */
type TurnMemory = { documents: MemoryPromptDocument[]; indexed: boolean };

/**
 * Memory over the budget is shown as entries: those with an end (a state in force), the newest,
 * then those this turn is about, ranked by shared words (fused with closeness in meaning when an
 * embedding model is configured) and, when a decision engine is configured,
 * by its answer on whether the turn needs each. A model on a local server gets a small budget and
 * a few entries; any other only past the size it could read whole, filled up to that size.
 */
export async function selectTurnMemory(input: {
  documents: MemoryPromptDocument[];
  query: TurnMemoryQuery;
  servedLocally: boolean;
  decisions?: FastDecisionProvider;
  /** Finds entries by meaning, fused with the word ranking; absent leaves the word ranking alone. */
  meaning?: MeaningRanker;
  context: AdapterContext;
  /** Hides protected values in text sent to the decision engine. */
  hide?: (text: string) => string;
}): Promise<TurnMemory> {
  const { documents, query, servedLocally: local } = input;
  const budget = local ? LOCAL_MEMORY_BYTES : agentMemoryMaxBytes();
  const stored = documents.reduce((sum, document) => sum + byteLength(document.content), 0);
  if (stored <= budget) return { documents, indexed: false };

  const entries = memoryEntries(documents);
  const recent = entries
    .filter((entry) => !entry.ends)
    .sort(newerFirst)
    .slice(0, RECENT_ENTRIES);
  const core = [...entries.filter((entry) => entry.ends).sort(newerFirst), ...recent];
  const coreKeys = new Set(core.map(entryKey));
  const rest = entries.filter((entry) => !coreKeys.has(entryKey(entry)));
  const ranked = await rankForTurn(rest, query, input.meaning, input.context.signal);
  const relevant =
    (input.decisions &&
      (await decideRelevant(
        input.decisions,
        candidates(ranked, rest),
        query,
        input.context,
        input.hide ?? ((text) => text),
      ))) ??
    ranked.map(({ entry }) => entry);

  const chosen = new Set<string>();
  let used = 0;
  const take = (entry: MemoryEntry) => {
    const bytes = byteLength(entry.text) + 1;
    if (chosen.has(entryKey(entry)) || used + bytes > budget) return;
    chosen.add(entryKey(entry));
    used += bytes;
  };
  core.forEach(take);
  for (const entry of relevant.slice(0, local ? RELEVANT_ENTRIES : undefined)) take(entry);
  if (!local) [...rest].sort(newerFirst).forEach(take);
  return { documents: documentsWithEntries(documents, chosen), indexed: true };
}

/** The best-ranked entries, then the newest unranked ones, so the engine can find what no word matched. */
export function candidates(
  ranked: Array<{ entry: MemoryEntry; score: number }>,
  rest: MemoryEntry[],
): Array<{ entry: MemoryEntry; score: number }> {
  const picked = ranked.slice(0, DECISION_CANDIDATES);
  const seen = new Set(picked.map(({ entry }) => entryKey(entry)));
  for (const entry of [...rest].sort(newerFirst)) {
    if (picked.length >= DECISION_CANDIDATES) break;
    if (!seen.has(entryKey(entry))) picked.push({ entry, score: 0 });
  }
  return picked;
}

/**
 * Entries the engine is sure the turn needs, most likely first, then those it is unsure about
 * that words matched; entries it is sure are unneeded are left out. Undefined when it is
 * unavailable or misses the deadline, so the word ranking decides.
 */
export async function decideRelevant(
  provider: FastDecisionProvider,
  weighed: Array<{ entry: MemoryEntry; score: number }>,
  query: TurnMemoryQuery,
  context: AdapterContext,
  hide: (text: string) => string,
): Promise<MemoryEntry[] | undefined> {
  if (!weighed.length) return undefined;
  const signal = deadlineSignal(MEMORY_DECISION_DEADLINE_MS, context.signal);
  try {
    const { answers } = await withAbort(
      provider.decide(
        {
          state: {
            rubricVersion: MEMORY_RELEVANCE_VERSION,
            message: hide(sliceWellFormed(query.text, DECISION_TEXT_CHARS)),
            ...(query.context && {
              earlier: hide(sliceWellFormed(query.context, DECISION_TEXT_CHARS)),
            }),
          },
          questions: Object.fromEntries(
            weighed.map(({ entry }, index) => [
              `e${index}`,
              memoryRelevanceQuestion(hide(entry.text)),
            ]),
          ),
        },
        { ...context, signal },
      ),
      signal,
    );
    const needed: Array<{ entry: MemoryEntry; probability: number }> = [];
    const unsure: MemoryEntry[] = [];
    weighed.forEach(({ entry, score }, index) => {
      const answer = answers[`e${index}`];
      const sure = answer && !answer.abstain && answer.route === "auto";
      if (sure && answer.value === "needed")
        needed.push({ entry, probability: answer.probability });
      else if (!sure && score > 0) unsure.push(entry);
    });
    return [
      ...needed
        .sort((left, right) => right.probability - left.probability)
        .map(({ entry }) => entry),
      ...unsure,
    ];
  } catch (error) {
    getLogger().warn("memory relevance decision unavailable", { error });
    return undefined;
  }
}
