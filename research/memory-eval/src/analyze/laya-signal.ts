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
  /** Position of the entry in the pool, 0 = best by the base ranking (BM25 or hybrid). */
  baseRank: number;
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

/** The base ranking as a score: higher is better, so the AUC reads the same way as for P(needed). */
export const baseScore = (point: Pick<SignalPoint, "baseRank">) => -point.baseRank;

/** AUC with a percentile bootstrap that resamples whole conversations. `score` defaults to P(needed). */
export function bootstrapAuc<T extends Pick<SignalPoint, "relevant" | "group">>(
  points: readonly T[],
  options: { iterations?: number; seed?: number; level?: number } = {},
  score: (point: T) => number = (point) => (point as unknown as SignalPoint).p,
): Interval {
  const level = options.level ?? 0.95;
  const stats = bootstrap(
    points.length,
    (indices) =>
      rocAuc(
        indices.map((i) => score(points[i]!)),
        indices.map((i) => points[i]!.relevant),
      ),
    { ...options, clusters: points.map((point) => point.group) },
  );
  return {
    estimate: rocAuc(
      points.map(score),
      points.map((point) => point.relevant),
    ),
    low: quantile(stats, (1 - level) / 2),
    high: quantile(stats, 1 - (1 - level) / 2),
  };
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
const clip = (p: number) => Math.min(1 - 1e-3, Math.max(1e-3, p));

/** Features of the combined model: the logit of P(needed) and minus the log of the base rank. */
export const combinedFeatures = (point: Pick<SignalPoint, "p" | "baseRank">): number[] => [
  1,
  Math.log(clip(point.p) / (1 - clip(point.p))),
  -Math.log(1 + point.baseRank),
];

/** Logistic regression by Newton steps with a small ridge on the slopes (not the intercept). */
export function fitLogistic(x: readonly number[][], y: readonly boolean[], ridge = 1e-2): number[] {
  const dim = x[0]?.length ?? 0;
  const w = new Array<number>(dim).fill(0);
  for (let step = 0; step < 25; step += 1) {
    const grad = new Array<number>(dim).fill(0);
    const hess = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));
    x.forEach((row, i) => {
      const p = sigmoid(row.reduce((a, v, j) => a + v * w[j]!, 0));
      for (let j = 0; j < dim; j += 1) {
        grad[j]! += (p - (y[i] ? 1 : 0)) * row[j]!;
        for (let k = 0; k < dim; k += 1) hess[j]![k]! += p * (1 - p) * row[j]! * row[k]!;
      }
    });
    for (let j = 1; j < dim; j += 1) {
      grad[j]! += ridge * w[j]!;
      hess[j]![j]! += ridge;
    }
    const delta = solve(hess, grad);
    if (!delta) break;
    let size = 0;
    for (let j = 0; j < dim; j += 1) {
      w[j]! -= delta[j]!;
      size = Math.max(size, Math.abs(delta[j]!));
    }
    if (size < 1e-8) break;
  }
  return w;
}

/** Gauss-Jordan elimination with partial pivoting; undefined when the matrix is singular. */
function solve(a: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1)
      if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    if (Math.abs(m[pivot]![col]!) < 1e-12) return undefined;
    [m[col], m[pivot]] = [m[pivot]!, m[col]!];
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c += 1) m[r]![c]! -= factor * m[col]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/**
 * Out-of-fold scores of the logistic combination of P(needed) and the base rank: each
 * conversation is scored by a model fitted on all the others, so no point is scored by a model
 * that saw its conversation. Undefined with fewer than two conversations or a class missing.
 */
export function leaveOneConversationOut(
  points: readonly SignalPoint[],
): Array<SignalPoint & { oof: number }> | undefined {
  const groups = [...new Set(points.map((point) => point.group))];
  if (groups.length < 2) return undefined;
  const out: Array<SignalPoint & { oof: number }> = [];
  for (const group of groups) {
    const train = points.filter((point) => point.group !== group);
    if (!train.some((p) => p.relevant) || train.every((p) => p.relevant)) return undefined;
    const w = fitLogistic(
      train.map(combinedFeatures),
      train.map((point) => point.relevant),
    );
    for (const point of points.filter((p) => p.group === group))
      out.push({
        ...point,
        oof: combinedFeatures(point).reduce((a, v, j) => a + v * w[j]!, 0),
      });
  }
  return out;
}

export type AddedInformation = {
  base: Interval;
  laya: Interval;
  combined: Interval;
  /** Combined (out of fold) minus base AUC, bootstrap over conversations. */
  gain: Interval;
};

/**
 * Does P(needed) carry information the base ranking lacks? The AUC of the base rank on the same
 * pool, of P(needed), and of their logistic combination scored out of fold by conversation, with
 * the gain of the combination over the base ranking.
 */
export function addedInformation(
  points: readonly SignalPoint[],
  options: { iterations?: number; seed?: number } = {},
): AddedInformation | undefined {
  if (!points.some((p) => p.relevant) || points.every((p) => p.relevant)) return undefined;
  const folded = leaveOneConversationOut(points);
  const base = bootstrapAuc(points, options, baseScore);
  const laya = bootstrapAuc(points, options);
  const nan = { estimate: Number.NaN, low: Number.NaN, high: Number.NaN };
  if (!folded) return { base, laya, combined: nan, gain: nan };
  const combined = bootstrapAuc(folded, options, (point) => point.oof);
  const stats = bootstrap(
    folded.length,
    (indices) => {
      const rel = indices.map((i) => folded[i]!.relevant);
      return (
        rocAuc(
          indices.map((i) => folded[i]!.oof),
          rel,
        ) -
        rocAuc(
          indices.map((i) => baseScore(folded[i]!)),
          rel,
        )
      );
    },
    { ...options, clusters: folded.map((point) => point.group) },
  );
  return {
    base,
    laya,
    combined,
    gain: {
      estimate: combined.estimate - base.estimate,
      low: quantile(stats, 0.025),
      high: quantile(stats, 0.975),
    },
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
  /** Calls this condition made itself. Calls a sibling made and this row reused are not here. */
  calls: DecisionCall[];
  /** Rows that reused a sibling condition's call (`info.decisionShared`); counted there, once. */
  sharedRows: number;
  deadlines: number[];
};

type PoolInfo = {
  poolSources?: string[][];
  decisionCalls?: DecisionCall[];
  decisionShared?: boolean;
  deadlineMs?: number;
};

/**
 * Selection latency as if the condition had run alone: a row that reused a sibling's Laya call
 * did not wait for it, so the call's time is added back. Used for latency tables; the call
 * itself is still counted once in the timeout table.
 */
export function standaloneLatencyMs(row: Pick<RetrievalRow, "latencyMs" | "info">): number {
  const info = (row.info ?? {}) as PoolInfo;
  if (!info.decisionShared) return row.latencyMs;
  return row.latencyMs + (info.decisionCalls ?? []).reduce((total, call) => total + call.ms, 0);
}

/** Joins each answer `e<i>` of a condition's calls to pool entry i and its gold relevance. */
export function collectSignal(condition: string, rows: readonly RetrievalRow[]): ConditionSignal {
  const out: ConditionSignal = {
    condition,
    joined: 0,
    skipped: 0,
    noGold: 0,
    points: [],
    calls: [],
    sharedRows: 0,
    deadlines: [],
  };
  for (const row of rows) {
    const info = (row.info ?? {}) as PoolInfo;
    if (!info.decisionCalls?.length) continue;
    // A shared row carries a copy of the sibling's call (so its answers still join): count the
    // call once, in the row that made it.
    if (info.decisionShared) out.sharedRows += 1;
    else out.calls.push(...info.decisionCalls);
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
          baseRank: Number(index),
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

const interval = (value: Interval) =>
  Number.isFinite(value.estimate)
    ? `${fmt(value.estimate)} [${fmt(value.low)}, ${fmt(value.high)}]`
    : "-";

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
    .filter((signal) => signal.calls.length || signal.sharedRows);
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
    const added = withPoints.map((signal) =>
      addedInformation(signal.points, { iterations: SIGNAL_ITERATIONS }),
    );
    lines.push(
      "### Does Laya add information beyond the base ranking?",
      "",
      "On the same pool and the same answers: the AUC of the **base ranking** (BM25 or hybrid position in the pool, earlier is better), of P(needed), and of a logistic combination of the two (logit P(needed) and minus log base rank), scored out of fold by leaving one conversation out. **Gain** is the combined AUC minus the base AUC; an interval above 0 means Laya's probability carries information the base rank lacks. The combination is a diagnostic fitted only on the other conversations of the run, never a selector. Pools are 12 entries of which usually few are relevant, and the `-fuse` and `-prob` conditions share a base with their plain counterpart.",
      "",
      table(
        [
          "condition",
          "AUC base rank [CI]",
          "AUC P(needed) [CI]",
          "AUC combined, out of fold [CI]",
          "gain over base [CI]",
        ],
        withPoints.map((signal, i) => [
          signal.condition,
          added[i] ? interval(added[i]!.base) : "-",
          added[i] ? interval(added[i]!.laya) : "-",
          added[i] ? interval(added[i]!.combined) : "-",
          added[i] ? interval(added[i]!.gain) : "-",
        ]),
      ),
      "",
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
    `**Shared calls are counted once.** The \`-prob\` and \`-fuse\` conditions of a family ask Laya identical questions, so whichever ran first for an item made the call and the other reused it (\`info.decisionShared\`, answers copied so each condition's AUC still uses its own rows). A reused call is listed under the condition that made it and not again under the one that reused it; "reused" counts the rows that did. Calls counted per condition are therefore partial for those pairs, but the sum over conditions has no duplicates.`,
    "",
    `A call counts as timed out when it errored or took longer than the product's ${PRODUCT_DECISION_DEADLINE_MS} ms, whatever deadline the study allowed it. The product conditions (without \`-prob\`) run with the product's own deadline and fall back when it is missed; the \`-prob\` conditions use the study's deadline (below), so their quality is measured without those timeouts.`,
    "",
    table(
      [
        "condition",
        "calls (own)",
        "rows reusing a sibling's call",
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
          String(signal.sharedRows),
          String(signal.calls.filter((call) => !call.ok).length),
          signal.calls.length ? `${late} (${pct(late / signal.calls.length)})` : "-",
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
