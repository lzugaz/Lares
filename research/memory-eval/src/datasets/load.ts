import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { seededShuffle } from "../metrics/stats.js";
import { loadLocomo } from "./locomo.js";
import { loadLongMemEval } from "./longmemeval.js";
import type { SourceName } from "./sources.js";
import { rawPath, sha256File } from "./sources.js";
import { loadSynthetic } from "./synthetic.js";
import type { DatasetName, EvalItem } from "./types.js";

const SOURCE: Record<DatasetName, SourceName | undefined> = {
  synthetic: undefined,
  locomo: "locomo",
  "locomo-turns": "locomo",
  "longmemeval-s": "longmemeval-s",
};

export async function loadDataset(
  name: DatasetName,
  options: { dataDir: string; includeAdversarial: boolean },
): Promise<{ items: EvalItem[]; sha256?: string }> {
  const source = SOURCE[name];
  if (!source) return { items: loadSynthetic() };
  const file = rawPath(options.dataDir, source);
  if (!existsSync(file))
    throw new Error(`${file} is missing: run \`download --dataset ${source}\` first.`);
  const items =
    name === "longmemeval-s"
      ? loadLongMemEval(file)
      : loadLocomo(file, name === "locomo-turns" ? "turns" : "observations", options);
  return { items, sha256: await sha256File(file) };
}

export type Split = "dev" | "test" | "all";

/**
 * A fixed fifth of the questions (by a hash of the question id, never by results) is the dev
 * split for any tuning; confirmatory runs use the rest. LoCoMo has only ten conversations, so dev
 * and test questions share conversations: tuning sees the memories, never the test questions.
 */
export function splitOf(id: string): "dev" | "test" {
  return createHash("sha256").update(id).digest()[0]! % 5 === 0 ? "dev" : "test";
}

/**
 * The questions a run uses: a seeded shuffle, optionally limited, so every condition and every
 * rerun with the same seed sees the same questions in the same order.
 */
export function sampleItems(
  items: EvalItem[],
  options: { limit?: number; seed: number; categories?: string[]; split: Split },
): EvalItem[] {
  const kept = items.filter(
    (item) =>
      (!options.categories?.length || options.categories.includes(item.category)) &&
      (options.split === "all" || splitOf(item.id) === options.split),
  );
  const shuffled = seededShuffle(kept, options.seed);
  return options.limit ? shuffled.slice(0, options.limit) : shuffled;
}
