import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { entryKey, rankMemoryEntries } from "@lares/adapters/memory-index";
import { candidates } from "@lares/adapters/memory-selection";
import { buildCorpus } from "../memory/corpus.js";
import { seededShuffle } from "../metrics/stats.js";
import type { EvalItem } from "./types.js";

/** Fixed once and recorded in every export header; changing it changes which conversations train. */
export const SPLIT_SEED = 20_250_601;
/** Share of conversations held out as test, rounded up. */
export const TEST_FRACTION = 0.3;

/**
 * Conversations (the dataset's `group`) assigned to training and to test. Sorted before the
 * seeded shuffle, so the answer does not depend on load order; disjoint by construction.
 */
export function splitConversations(
  groups: Iterable<string>,
  seed = SPLIT_SEED,
  testFraction = TEST_FRACTION,
): { train: string[]; test: string[] } {
  const sorted = [...new Set(groups)].sort();
  const shuffled = seededShuffle(sorted, seed);
  const tests = Math.min(sorted.length - 1, Math.max(1, Math.ceil(sorted.length * testFraction)));
  return {
    test: shuffled.slice(0, tests).sort(),
    train: shuffled.slice(tests).sort(),
  };
}

export type RelevancePair = {
  type: "pair";
  conversation: string;
  questionId: string;
  category: string;
  /** The message the bot is answering: the question. */
  message: string;
  /** Earlier turns of the chat. Question sets have none, so this is null. */
  earlier: string | null;
  entryId: string;
  /** The memory entry as the decision engine is shown it. */
  entry: string;
  label: "needed" | "not_needed";
  /** Whether the product's candidate pool (BM25 top 12 topped up with the newest) holds it. */
  inPool: boolean;
};

/**
 * One question's pairs: every entry carrying gold evidence for it is `needed`; the other entries
 * of the product's candidate pool are `not_needed` (the hard negatives the engine really weighs).
 * Empty when no entry carries the question's evidence.
 */
export function pairsFor(item: EvalItem): RelevancePair[] {
  const corpus = buildCorpus(item.corpus);
  const gold = new Set(item.evidence);
  const carriesGold = (entry: (typeof corpus.entries)[number]) =>
    corpus.itemOf(entry).sources.some((source) => gold.has(source));
  const pool = new Set(
    candidates(rankMemoryEntries(corpus.entries, { text: item.question }), corpus.entries).map(
      ({ entry }) => entryKey(entry),
    ),
  );
  const pairs = corpus.entries
    .filter((entry) => carriesGold(entry) || pool.has(entryKey(entry)))
    .map((entry) => ({
      type: "pair" as const,
      conversation: item.group,
      questionId: item.id,
      category: item.category,
      message: item.question,
      earlier: null,
      entryId: corpus.itemOf(entry).id,
      entry: entry.text,
      label: carriesGold(entry) ? ("needed" as const) : ("not_needed" as const),
      inPool: pool.has(entryKey(entry)),
    }));
  return pairs.some((pair) => pair.label === "needed") ? pairs : [];
}

/** Writes `out`: a header line, then one pair per line, for the conversations of `split`. */
export function exportRelevance(
  items: EvalItem[],
  options: { split: "train" | "test"; out: string; datasetSha256?: string },
) {
  const conversations = splitConversations(items.map((item) => item.group));
  const chosen = new Set(conversations[options.split]);
  const pairs = items
    .filter((item) => chosen.has(item.group) && item.evidence.length)
    .flatMap(pairsFor);
  const header = {
    type: "header",
    dataset: items[0]?.dataset,
    datasetSha256: options.datasetSha256,
    split: options.split,
    splitSeed: SPLIT_SEED,
    testFraction: TEST_FRACTION,
    conversations,
    labelRule:
      "needed when the entry carries gold evidence for the question, else not_needed; negatives are the other entries of the product candidate pool (BM25 top 12 topped up with the newest)",
    contaminationRule:
      "train only on split=train; every evaluation of a model trained on it uses only conversations listed under conversations.test",
    pairs: pairs.length,
    needed: pairs.filter((pair) => pair.label === "needed").length,
  };
  mkdirSync(path.dirname(options.out), { recursive: true });
  writeFileSync(
    options.out,
    `${[header, ...pairs].map((row) => JSON.stringify(row)).join("\n")}\n`,
  );
  return header;
}
