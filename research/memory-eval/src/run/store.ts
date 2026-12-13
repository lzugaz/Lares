import { appendFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";

export type RetrievalRow = {
  condition: string;
  itemId: string;
  dataset: string;
  group: string;
  category: string;
  abstention: boolean;
  gold: string[];
  /**
   * Gold evidence that some memory entry carries. Recall is measured against this: evidence no
   * entry carries (a LoCoMo turn no observation cites) cannot be selected by any condition.
   */
  goldInCorpus: string[];
  /** Evidence ids of the selector's ranked list (first 20), before the K and budget cut. */
  rankedSources: string[][];
  /** Item ids and evidence ids of what the turn is shown. */
  selected: string[];
  selectedSources: string[][];
  corpusEntries: number;
  memoryTokens: number;
  latencyMs: number;
  info?: Record<string, unknown>;
  error?: string;
};

export type AnswerRow = {
  condition: string;
  itemId: string;
  model: string;
  response: string;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  outputTokens: number;
  loadMs: number;
  /** Full memory only: the same request repeated at once, its prefix cached as in a later turn. */
  warmTtftMs?: number;
  warmTotalMs?: number;
  promptEstimate: number;
  overContext: boolean;
  error?: string;
};

export type JudgmentRow = {
  condition: string;
  itemId: string;
  judgeModel: string;
  rubricVersion: string;
  verdict: boolean | null;
  reason: string;
  error?: string;
};

export const rowKey = (row: { condition: string; itemId: string }) =>
  `${row.condition}|${row.itemId}`;

/** Append-only JSONL. The last row for a key wins, so a retried item replaces its failed row. */
export class JsonlTable<T extends { condition: string; itemId: string; error?: string }> {
  readonly file: string;
  constructor(dir: string, name: string) {
    this.file = path.join(dir, `${name}.jsonl`);
  }

  all(): Map<string, T> {
    const rows = new Map<string, T>();
    if (!existsSync(this.file)) return rows;
    for (const line of readFileSync(this.file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as T;
      rows.set(rowKey(row), row);
    }
    return rows;
  }

  /** Keys with a successful row, which a resumed run skips. */
  done(): Set<string> {
    return new Set([...this.all()].filter(([, row]) => !row.error).map(([key]) => key));
  }

  append(row: T): void {
    appendFileSync(this.file, `${JSON.stringify(row)}\n`);
  }
}
