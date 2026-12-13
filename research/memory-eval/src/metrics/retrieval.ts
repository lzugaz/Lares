/**
 * Retrieval metrics over a selection, where each selected entry carries the evidence ids it
 * came from (a dialogue turn, a session, or the entry itself). Evidence is counted once however
 * many entries (chunks, observations) point at it.
 */
export type RankedSources = ReadonlyArray<readonly string[]>;

/** Share of gold evidence ids covered by the first k entries. */
export function recallAtK(ranked: RankedSources, gold: readonly string[], k: number): number {
  if (!gold.length) return Number.NaN;
  const wanted = new Set(gold);
  const found = new Set<string>();
  for (const sources of ranked.slice(0, k))
    for (const source of sources) if (wanted.has(source)) found.add(source);
  return found.size / wanted.size;
}

/** 1 when every gold evidence id is in the first k entries, else 0. */
export function allAtK(ranked: RankedSources, gold: readonly string[], k: number): number {
  return gold.length ? Number(recallAtK(ranked, gold, k) === 1) : Number.NaN;
}

/** Share of the first k entries that point at gold evidence; NaN for an empty selection. */
export function precisionAtK(ranked: RankedSources, gold: readonly string[], k: number): number {
  const top = ranked.slice(0, k);
  if (!top.length || !gold.length) return Number.NaN;
  const wanted = new Set(gold);
  return top.filter((sources) => sources.some((source) => wanted.has(source))).length / top.length;
}

/** Reciprocal rank of the first entry that points at gold evidence, 0 when none does. */
export function reciprocalRank(ranked: RankedSources, gold: readonly string[]): number {
  if (!gold.length) return Number.NaN;
  const wanted = new Set(gold);
  const index = ranked.findIndex((sources) => sources.some((source) => wanted.has(source)));
  return index < 0 ? 0 : 1 / (index + 1);
}
