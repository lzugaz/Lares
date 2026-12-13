import type { MemoryPromptDocument } from "@lares/adapters/memory-context-prompt";

/** One memory entry: a single line as Lares memory stores it, with the evidence it came from. */
export type MemoryItem = {
  id: string;
  /** The full line as written to the memory document, including any `(saved ...)` stamp. */
  line: string;
  /** Markdown heading the line sits under (a session, a topic), or "" for none. */
  heading: string;
  /** Evidence ids this entry carries: a dialogue turn, its session, or the entry itself. */
  sources: string[];
  scope?: MemoryPromptDocument["scope"];
  path?: string;
};

/** A memory store shared by the questions asked of it (one conversation, one haystack). */
export type Corpus = { id: string; items: MemoryItem[] };

export type EvalItem = {
  id: string;
  dataset: string;
  /** Cluster for the bootstrap: questions about the same conversation are not independent. */
  group: string;
  category: string;
  question: string;
  /** When the question is asked, for datasets that date it. */
  questionDate?: string;
  /** Gold answer; absent for retrieval-only sets. */
  answer?: string;
  /** The right answer is that memory does not say. */
  abstention: boolean;
  corpus: Corpus;
  /** Gold evidence ids, matched against `MemoryItem.sources`. Empty when none applies. */
  evidence: string[];
};

export type DatasetName = "synthetic" | "locomo" | "locomo-turns" | "longmemeval-s";
export const DATASETS: readonly DatasetName[] = [
  "synthetic",
  "locomo",
  "locomo-turns",
  "longmemeval-s",
];

/** One line, never read as a heading, so it stays a single memory entry. */
export function memoryLine(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^#+\s*/, "");
}
