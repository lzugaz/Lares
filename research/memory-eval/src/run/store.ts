import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeSync,
} from "node:fs";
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
      let row: T;
      try {
        row = JSON.parse(line) as T;
      } catch {
        continue; // a last line cut off by a crash: ignored, and the item is simply redone
      }
      rows.set(rowKey(row), row);
    }
    return rows;
  }

  /** Keys with a successful row, which a resumed run skips. */
  done(): Set<string> {
    return new Set([...this.all()].filter(([, row]) => !row.error).map(([key]) => key));
  }

  /** Writes one row and fsyncs it, so a crash loses at most the row being written. */
  append(row: T): void {
    appendJsonLine(this.file, row);
  }
}

/** Appends one JSON line and fsyncs it; a torn last line from a crash is ended first. */
export function appendJsonLine(file: string, value: unknown): void {
  const fd = openSync(file, "a");
  try {
    let prefix = "";
    const size = statSync(file).size;
    if (size > 0) {
      // A crash can leave a last line without its newline; end it so this row starts a fresh line.
      const last = Buffer.alloc(1);
      const reader = openSync(file, "r");
      try {
        readSync(reader, last, 0, 1, size - 1);
      } finally {
        closeSync(reader);
      }
      if (last[0] !== 0x0a) prefix = "\n";
    }
    writeSync(fd, `${prefix}${JSON.stringify(value)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
