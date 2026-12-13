import { memoryEntries } from "@lares/adapters/memory-index";
import { LABELED_QUERIES, LARGE_MEMORY } from "@lares/adapters/memory-selection-test-support";
import type { Corpus, EvalItem } from "./types.js";

/**
 * The 191-entry memory and 20 labelled turns the product's selection tests use, unchanged:
 * three documents (member, bot, shared). Retrieval only; it has no gold answers.
 */
export function loadSynthetic(): EvalItem[] {
  const corpus: Corpus = {
    id: "synthetic",
    items: memoryEntries(LARGE_MEMORY).map((entry) => {
      const id = `${entry.scope}:${entry.line}`;
      const line = LARGE_MEMORY.find((d) => d.scope === entry.scope)!.content.split("\n")[
        entry.line
      ]!;
      return {
        id,
        line,
        heading: entry.heading,
        sources: [id],
        scope: entry.scope,
        path: entry.path,
      };
    }),
  };
  return LABELED_QUERIES.map((query, index) => ({
    id: `synthetic:q${index}`,
    dataset: "synthetic",
    // One shared memory, but each turn is labelled on its own: resample turns.
    group: `synthetic:q${index}`,
    category: "labelled",
    question: query.text,
    abstention: false,
    corpus,
    evidence: corpus.items
      .filter((item) => query.relevant.some((needle) => item.line.includes(needle)))
      .map((item) => item.id),
  }));
}
