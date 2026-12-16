import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { FastDecisionRequest } from "@lares/adapter-kit";
import type { DecisionCall } from "../clients/decisions.js";
import { appendJsonLine } from "../run/store.js";
import type { RelevanceAnswer } from "./probabilities.js";

/** Which base ranking built the pool: only conditions of one family can share a call. */
export type DecisionFamily = "bm25" | "hybrid";

export const DECISION_CACHE_FILE = "decision-cache.jsonl";

/**
 * Hash of the exact request (message, earlier context, the ordered question ids and texts, the
 * rubric version) plus the deadline. Any byte that differs gives another hash.
 */
export function requestHash(request: FastDecisionRequest, deadlineMs: number): string {
  return createHash("sha256")
    .update(JSON.stringify([request.state, Object.entries(request.questions), deadlineMs]))
    .digest("hex");
}

export type SharedDecision = {
  answers: Array<RelevanceAnswer | undefined>;
  calls: DecisionCall[];
};

type Entry = { itemId: string; family: DecisionFamily; hash: string } & {
  /** `null` stands for an entry the engine gave no answer for (JSON has no undefined in arrays). */
  answers: Array<RelevanceAnswer | null>;
  calls: DecisionCall[];
};

const keyOf = (itemId: string, family: DecisionFamily, hash: string) =>
  `${itemId}|${family}|${hash}`;

/**
 * The `-prob` and `-fuse` conditions of one family ask the engine the identical questions, so
 * the first to run makes the call and the second reuses it. The cache is an append-only JSONL in
 * the run directory (fsync per entry), loaded at start, so a resumed or crashed run keeps it.
 * Only successful calls are stored: a failed call is retried by whoever runs next.
 */
export class DecisionCache {
  readonly file: string;
  private readonly entries = new Map<string, SharedDecision>();

  constructor(dir: string) {
    this.file = path.join(dir, DECISION_CACHE_FILE);
    if (!existsSync(this.file)) return;
    for (const line of readFileSync(this.file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as Entry;
        this.entries.set(keyOf(entry.itemId, entry.family, entry.hash), {
          answers: entry.answers.map((answer) => answer ?? undefined),
          calls: entry.calls,
        });
      } catch {
        // a last line cut off by a crash: ignored, and that call is simply made again
      }
    }
  }

  get(itemId: string, family: DecisionFamily, hash: string): SharedDecision | undefined {
    return this.entries.get(keyOf(itemId, family, hash));
  }

  set(itemId: string, family: DecisionFamily, hash: string, value: SharedDecision): void {
    this.entries.set(keyOf(itemId, family, hash), value);
    const entry: Entry = {
      itemId,
      family,
      hash,
      answers: value.answers.map((answer) => answer ?? null),
      calls: value.calls,
    };
    appendJsonLine(this.file, entry);
  }

  get size(): number {
    return this.entries.size;
  }
}
