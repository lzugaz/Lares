import type { DecisionCall } from "../clients/decisions.js";
import { PRODUCT_DECISION_DEADLINE_MS } from "../clients/decisions.js";
import { pNeeded } from "../memory/probabilities.js";
import type { Interval } from "../metrics/stats.js";
import { bootstrap, quantile } from "../metrics/stats.js";
import type { RetrievalRow } from "../run/store.js";

/** One Laya answer joined to the pool entry it was about. */
export type SignalPoint = {
  /** P(needed); abstained answers keep theirs. */
  p: number;
  /** The entry carries gold evidence for the question. */
  relevant: boolean;
  route: string;
  abstain: boolean;
  value: string;
  group: string;
};

/**
 * ROC AUC: the chance that a relevant entry gets a higher P(needed) than an irrelevant one, ties
 * counting half (Mann-Whitney U over mid-ranks). 0.5 is no signal. NaN when a class is empty.
 */
export function rocAuc(scores: readonly number[], relevant: readonly boolean[]): number {
  const positives = relevant.filter(Boolean).length;
  const negatives = relevant.length - positives;
  if (!positives || !negatives) return Number.NaN;
  const order = scores.map((_, i) => i).sort((a, b) => scores[a]! - scores[b]!);
  let rankSum = 0;
  for (let start = 0; start < order.length; ) {
    let end = start;
    while (end + 1 < order.length && scores[order[end + 1]!] === scores[order[start]!]) end += 1;
    const midRank = (start + end) / 2 + 1;
    for (let i = start; i <= end; i += 1) if (relevant[order[i]!]) rankSum += midRank;
    start = end + 1;
  }
  return (rankSum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

/** AUC with a percentile bootstrap that resamples whole conversations. */
export function bootstrapAuc(
  points: readonly SignalPoint[],
  options: { iterations?: number; seed?: number; level?: number } = {},
): Interval {
  const level = options.level ?? 0.95;
  const stats = bootstrap(
    points.length,
    (indices) =>
      rocAuc(
        indices.map((i) => points[i]!.p),
        indices.map((i) => points[i]!.relevant),
      ),
    { ...options, clusters: points.map((point) => point.group) },
  );
  return {
    estimate: rocAuc(
      points.map((point) => point.p),
      points.map((point) => point.relevant),
    ),
    low: quantile(stats, (1 - level) / 2),
    high: quantile(stats, 1 - (1 - level) / 2),
  };
}

export type CalibrationBin = {
  n: number;
  low: number;
  high: number;
  meanP: number;
  observed: number;
};

/**
 * Equal-count bins by P(needed), lowest first: how often entries in each bin carry gold evidence
 * against the mean probability claimed. Calibrated means `observed` is close to `meanP`.
 */
export function calibrationBins(
  points: ReadonlyArray<Pick<SignalPoint, "p" | "relevant">>,
  bins = 10,
): CalibrationBin[] {
  const sorted = [...points].sort((a, b) => a.p - b.p);
  const out: CalibrationBin[] = [];
  for (let bin = 0; bin < bins; bin += 1) {
    const part = sorted.slice(
      Math.floor((bin * sorted.length) / bins),
      Math.floor(((bin + 1) * sorted.length) / bins),
    );
    if (!part.length) continue;
    out.push({
      n: part.length,
      low: part[0]!.p,
      high: part.at(-1)!.p,
      meanP: part.reduce((a, point) => a + point.p, 0) / part.length,
      observed: part.filter((point) => point.relevant).length / part.length,
    });
  }
  return out;
}

export type ConditionSignal = {
  condition: string;
  /** Rows whose calls could be joined (they recorded the pool). */
  joined: number;
  /** Rows with Laya calls but no recorded pool (made before the pool was recorded). */
  skipped: number;
  /** Questions with no reachable gold evidence: no relevance to score. */
  noGold: number;
  points: SignalPoint[];
  calls: DecisionCall[];
  deadlines: number[];
};

type PoolInfo = {
  poolSources?: string[][];
  decisionCalls?: DecisionCall[];
  deadlineMs?: number;
};

/** Joins each answer `e<i>` of a condition's calls to pool entry i and its gold relevance. */
export function collectSignal(condition: string, rows: readonly RetrievalRow[]): ConditionSignal {
  const out: ConditionSignal = {
    condition,
    joined: 0,
    skipped: 0,
    noGold: 0,
    points: [],
    calls: [],
    deadlines: [],
  };
  for (const row of rows) {
    const info = (row.info ?? {}) as PoolInfo;
    if (!info.decisionCalls?.length) continue;
    out.calls.push(...info.decisionCalls);
    if (info.deadlineMs !== undefined) out.deadlines.push(info.deadlineMs);
    if (!info.poolSources) {
      out.skipped += 1;
      continue;
    }
    if (!row.goldInCorpus.length) {
      out.noGold += 1;
      continue;
    }
    out.joined += 1;
    const wanted = new Set(row.goldInCorpus);
    for (const call of info.decisionCalls) {
      for (const [id, answer] of Object.entries(call.answers ?? {})) {
        const index = /^e(\d+)$/.exec(id)?.[1];
        const sources = index === undefined ? undefined : info.poolSources[Number(index)];
        const p = pNeeded(answer);
        if (!sources || p === undefined) continue;
        out.points.push({
          p,
          relevant: sources.some((source) => wanted.has(source)),
          route: answer.route,
          abstain: answer.abstain,
          value: answer.value,
          group: row.group,
        });
      }
    }
  }
  return out;
}

export const SIGNAL_ITERATIONS = 2_000;

const fmt = (value: number, digits = 3) => (Number.isFinite(value) ? value.toFixed(digits) : "-");
const pct = (value: number) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "-");
const table = (header: string[], rows: string[][]) =>
  [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");

function aucOf(points: readonly SignalPoint[]): string {
  const positives = points.filter((point) => point.relevant).length;
  if (!positives || positives === points.length) return "-";
  const interval = bootstrapAuc(points, { iterations: SIGNAL_ITERATIONS });
  return `${fmt(interval.estimate)} [${fmt(interval.low)}, ${fmt(interval.high)}]`;
}

const aucCell = (points: readonly SignalPoint[]) =>
  `${aucOf(points)} (n=${points.length}, relevant=${points.filter((point) => point.relevant).length})`;

/** The "Laya signal" section of the report; empty when no condition recorded Laya answers. */
export function layaSignalSection(rows: readonly RetrievalRow[], conditions: string[]): string[] {
  const signals = conditions
    .map((condition) =>
      collectSignal(
        condition,
        rows.filter((row) => row.condition === condition),
      ),
    )
    .filter((signal) => signal.calls.length);
  if (!signals.length) return [];
  const lines = [
    "## Laya signal",
    "",
    "Does Laya's P(needed) rank the memory entries that carry gold evidence above those that do not, whatever its route or abstain flag? Each answer `e<i>` is joined to the pool entry it was about and to whether that entry carries gold evidence (the same test as recall). **AUC 0.5 means no signal; 1.0 is a perfect ranking.** The interval is a 95% bootstrap over whole conversations. Signal exists when the lower bound is above 0.5; how much it helps depends on how far above. P(needed) is `probability` for a `needed` answer and `1 - probability` for `not_needed`; abstained answers keep their probability and are reported apart.",
    "",
  ];
  const skipped = signals.filter((signal) => signal.skipped);
  if (skipped.length)
    lines.push(
      `Rows without a recorded pool cannot be joined and are left out (${skipped.map((s) => `${s.condition}: ${s.skipped}`).join(", ")}); rerun those conditions in a new run to include them.`,
      "",
    );
  const withPoints = signals.filter((signal) => signal.points.length);
  if (withPoints.length) {
    lines.push(
      "### AUC of P(needed) against gold relevance",
      "",
      table(
        ["condition", "questions joined", "answers", "relevant", "AUC [CI]"],
        withPoints.map((signal) => [
          signal.condition,
          String(signal.joined),
          String(signal.points.length),
          pct(signal.points.filter((p) => p.relevant).length / signal.points.length),
          aucOf(signal.points),
        ]),
      ),
      "",
      "### AUC by route and by abstain",
      "",
      table(
        ["condition", "route auto", "route review", "not abstained", "abstained"],
        withPoints.map((signal) => [
          signal.condition,
          aucCell(signal.points.filter((p) => p.route === "auto")),
          aucCell(signal.points.filter((p) => p.route !== "auto")),
          aucCell(signal.points.filter((p) => !p.abstain)),
          aucCell(signal.points.filter((p) => p.abstain)),
        ]),
      ),
      "",
      "### Route and abstain mix",
      "",
    );
    const mix = withPoints.flatMap((signal) => {
      const groups = new Map<string, number>();
      for (const point of signal.points) {
        const key = `${point.value}/${point.route}${point.abstain ? "/abstain" : ""}`;
        groups.set(key, (groups.get(key) ?? 0) + 1);
      }
      return [...groups]
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => [
          signal.condition,
          key,
          String(count),
          pct(count / signal.points.length),
        ]);
    });
    lines.push(table(["condition", "value / route / abstain", "answers", "share"], mix), "");
    for (const signal of withPoints) {
      lines.push(
        `### Calibration, ${signal.condition} (deciles of P(needed), equal counts)`,
        "",
        table(
          ["decile", "answers", "P(needed) range", "mean P(needed)", "share relevant"],
          calibrationBins(signal.points).map((bin, i) => [
            String(i + 1),
            String(bin.n),
            `${fmt(bin.low)} to ${fmt(bin.high)}`,
            fmt(bin.meanP),
            fmt(bin.observed),
          ]),
        ),
        "",
      );
    }
  }
  lines.push(
    "### Timeouts at the product deadline",
    "",
    `A call counts as timed out when it errored or took longer than the product's ${PRODUCT_DECISION_DEADLINE_MS} ms, whatever deadline the study allowed it. The product conditions (without \`-prob\`) run with the product's own deadline and fall back when it is missed; the \`-prob\` conditions use the study's deadline (below), so their quality is measured without those timeouts.`,
    "",
    table(
      [
        "condition",
        "calls",
        "errored",
        `errored or > ${PRODUCT_DECISION_DEADLINE_MS} ms`,
        "ms p50 / p95 / max (answered calls)",
        "study deadline ms",
      ],
      signals.map((signal) => {
        const answered = signal.calls.filter((call) => call.ok).map((call) => call.ms);
        const late = signal.calls.filter(
          (call) => !call.ok || call.ms > PRODUCT_DECISION_DEADLINE_MS,
        ).length;
        const deadlines = [...new Set(signal.deadlines)].sort((a, b) => a - b);
        return [
          signal.condition,
          String(signal.calls.length),
          String(signal.calls.filter((call) => !call.ok).length),
          `${late} (${pct(late / signal.calls.length)})`,
          answered.length
            ? `${fmt(quantile(answered, 0.5), 0)} / ${fmt(quantile(answered, 0.95), 0)} / ${fmt(Math.max(...answered), 0)}`
            : "-",
          deadlines.length ? deadlines.join(", ") : `${PRODUCT_DECISION_DEADLINE_MS} (product)`,
        ];
      }),
    ),
    "",
  );
  return lines;
}
