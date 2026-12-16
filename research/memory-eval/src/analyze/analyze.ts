import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CONDITIONS } from "../memory/selectors.js";
import { allAtK, precisionAtK, recallAtK, reciprocalRank } from "../metrics/retrieval.js";
import type { Interval } from "../metrics/stats.js";
import {
  bootstrapMean,
  bootstrapRatio,
  cohenKappa,
  discordant,
  holm,
  mcnemarExact,
  mcnemarSampleSize,
  pairedBootstrap,
  quantile,
} from "../metrics/stats.js";
import { JUDGE_RUBRIC_VERSION } from "../prompts/judge.prompt.js";
import type { AnswerRow, JudgmentRow, RetrievalRow } from "../run/store.js";
import { JsonlTable, rowKey } from "../run/store.js";
import { layaSignalSection, standaloneLatencyMs } from "./laya-signal.js";

/** Pre-registered in PLAN.md; changing these after seeing results must be reported as such. */
export const PREREGISTERED = {
  /** H1 non-inferiority margin on answer accuracy, in absolute points. */
  accuracyMargin: 0.03,
  /** H1 minimum token reduction vs full memory. */
  tokenReduction: 0.5,
  alpha: 0.05,
  h2: [
    ["hybrid-laya", "hybrid"],
    ["hybrid-laya", "hybrid-ce"],
    ["hybrid-laya", "hybrid-llm"],
    ["bm25-laya", "bm25"],
  ],
  /**
   * Exploratory, added after the first run (see PLAN.md, Deviations): the probability re-rank
   * and fusion conditions, in a family of their own so the pre-registered H2 correction is unchanged.
   */
  h2prob: [
    ["hybrid-laya-prob", "hybrid"],
    ["hybrid-laya-prob", "hybrid-ce"],
    ["hybrid-laya-prob", "hybrid-llm"],
    ["bm25-laya-prob", "bm25"],
    ["bm25-laya-prob", "hybrid-ce"],
    ["bm25-laya-prob", "hybrid-llm"],
    // Added with the fusion conditions, after the smoke result (PLAN.md, Deviations).
    ["hybrid-laya-fuse", "hybrid"],
    ["hybrid-laya-fuse", "hybrid-ce"],
    ["hybrid-laya-fuse", "hybrid-llm"],
    ["bm25-laya-fuse", "bm25"],
    ["bm25-laya-fuse", "hybrid-ce"],
    ["bm25-laya-fuse", "hybrid-llm"],
  ],
  h4: [
    ["hybrid", "bm25"],
    ["embed", "bm25"],
    ["hybrid-laya", "bm25-laya"],
  ],
  h1: ["hybrid-laya", "bm25-laya", "shipped-laya"],
} as const;

const FINAL = new Set(["full", "shipped", "shipped-laya"]);
const ITERATIONS = 10_000;
const selectionLatency = (row: RetrievalRow | undefined) => (row ? standaloneLatencyMs(row) : 0);

type Config = {
  identity: {
    dataset: string;
    k: number;
    budgetTokens: number;
    decisions: string;
    chatModel: string;
    seed: number;
  };
  latest: {
    code: { gitSha?: string; dirty: boolean };
    hardware: Record<string, unknown>;
    versions: { decisionEngine?: unknown; reranker?: unknown; ollama?: string };
  };
};

const fmt = (value: number, digits = 3) => (Number.isFinite(value) ? value.toFixed(digits) : "-");
const ci = (interval: Interval, digits = 3) =>
  `${fmt(interval.estimate, digits)} [${fmt(interval.low, digits)}, ${fmt(interval.high, digits)}]`;
const pct = (value: number) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : "-");

function table(header: string[], rows: string[][]): string {
  return [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

const finite = (values: number[]) => values.filter(Number.isFinite);

/** The report for one run directory, as markdown. */
export function analyze(runDir: string): string {
  const config = JSON.parse(readFileSync(path.join(runDir, "config.json"), "utf8")) as Config;
  const { k } = config.identity;
  const retrieval = [...new JsonlTable<RetrievalRow>(runDir, "retrieval").all().values()];
  const answers = new JsonlTable<AnswerRow>(runDir, "answers").all();
  const judge = lastJudge(runDir);
  const judgeModel = judge?.model;
  const judgments = new Map(
    [...new JsonlTable<JudgmentRow>(runDir, "judgments").all()].filter(
      ([, row]) => row.judgeModel === judgeModel && row.rubricVersion === JUDGE_RUBRIC_VERSION,
    ),
  );
  const present = new Set(retrieval.map((row) => row.condition));
  const conditions: string[] = CONDITIONS.filter((condition) => present.has(condition));
  const ok = retrieval.filter((row) => !row.error);
  const rowsOf = (condition: string) => ok.filter((row) => row.condition === condition);
  const lines: string[] = [];

  lines.push(`# Memory selection report: ${path.basename(runDir)}`, "");
  const warnings: string[] = [];
  if (config.identity.decisions === "stub")
    warnings.push(
      "**Laya conditions used the STUB decision provider (word overlap), not Laya.** Their numbers say nothing about Laya.",
    );
  if (judge?.placeholder)
    warnings.push(
      "**The judge is a placeholder local model, not the validated judge.** Accuracy numbers are a pipeline check only.",
    );
  if (config.latest.code.dirty)
    warnings.push("The code had uncommitted changes when this run last started.");
  const items = new Set(ok.map((row) => row.itemId)).size;
  const needed = mcnemarSampleSize({ discordant: 0.15, delta: 0.05 });
  if (items < needed)
    warnings.push(
      `${items} questions: below the ${needed} the plan needs to detect a 5-point accuracy difference (80% power, 15% discordant pairs). Treat every difference as exploratory.`,
    );
  if (warnings.length) lines.push("## Warnings", "", ...warnings.map((w) => `- ${w}`), "");

  lines.push(
    "## Setup",
    "",
    `- Dataset: ${config.identity.dataset}; questions: ${items}; K = ${k}; memory budget = ${config.identity.budgetTokens} tokens; seed ${config.identity.seed}`,
    `- Chat model: ${config.identity.chatModel}; decision provider: ${config.identity.decisions}; judge: ${judgeModel ?? "none"} (rubric ${JUDGE_RUBRIC_VERSION})`,
    `- Code: ${config.latest.code.gitSha ?? "unknown"}${config.latest.code.dirty ? " (dirty)" : ""}`,
    `- Hardware: ${JSON.stringify(config.latest.hardware)}`,
    `- Ollama ${config.latest.versions.ollama ?? "?"}; decision engine health: ${JSON.stringify(config.latest.versions.decisionEngine ?? null)}; reranker health: ${JSON.stringify(config.latest.versions.reranker ?? null)}`,
    "- Intervals are 95% percentile bootstrap (10,000 resamples) resampling whole conversations (clusters); p-values are Holm-corrected within each hypothesis family.",
    "",
  );

  // Stage 1: retrieval.
  const metric = (row: RetrievalRow) => ({
    ranked: (n: number) => recallAtK(row.rankedSources, row.goldInCorpus, n),
    recall: recallAtK(row.selectedSources, row.goldInCorpus, Number.POSITIVE_INFINITY),
    all: allAtK(row.selectedSources, row.goldInCorpus, Number.POSITIVE_INFINITY),
    precision: precisionAtK(row.selectedSources, row.goldInCorpus, Number.POSITIVE_INFINITY),
    mrr: reciprocalRank(row.rankedSources, row.goldInCorpus),
  });
  const withGold = (rows: RetrievalRow[]) => rows.filter((row) => row.goldInCorpus.length);
  const anyCondition = ok.filter((row) => row.condition === conditions[0]);
  const goldTotal = anyCondition.reduce((a, row) => a + row.gold.length, 0);
  const goldReachable = anyCondition.reduce((a, row) => a + row.goldInCorpus.length, 0);
  lines.push(
    "## Stage 1: retrieval",
    "",
    `Gold evidence carried by some memory entry: ${goldReachable} of ${goldTotal} ids (${pct(goldReachable / goldTotal)}); questions with none (${anyCondition.filter((row) => !row.goldInCorpus.length).length}) are left out of retrieval metrics, and recall is over the reachable ids.`,
    "",
    "Recall@n is over the selector's ranked list before the K/budget cut (not meaningful for full memory or the shipped function, which do not rank). Selection metrics are over what the turn is shown. Precision skips empty selections.",
    "",
  );
  const retrievalRows = conditions.map((condition) => {
    const rows = rowsOf(condition);
    const gold = withGold(rows);
    const clusters = gold.map((row) => row.group);
    const m = gold.map(metric);
    const ranked = (n: number) =>
      FINAL.has(condition)
        ? "-"
        : fmt(finite(m.map((x) => x.ranked(n))).reduce((a, b) => a + b, 0) / gold.length);
    const precisions = gold
      .map((row, i) => ({ value: m[i]!.precision, group: row.group }))
      .filter((x) => Number.isFinite(x.value));
    const fallbacks = rows.filter((row) => row.info && "fallback" in row.info);
    return [
      condition,
      String(gold.length),
      ranked(1),
      ranked(3),
      ranked(5),
      ranked(10),
      ci(
        bootstrapMean(
          m.map((x) => x.recall),
          { clusters, iterations: ITERATIONS },
        ),
      ),
      fmt(m.reduce((a, x) => a + x.all, 0) / m.length),
      precisions.length
        ? ci(
            bootstrapMean(
              precisions.map((x) => x.value),
              { clusters: precisions.map((x) => x.group), iterations: ITERATIONS },
            ),
          )
        : "-",
      FINAL.has(condition) ? "-" : fmt(m.reduce((a, x) => a + x.mrr, 0) / m.length),
      fmt(rows.reduce((a, row) => a + row.selected.length, 0) / rows.length, 1),
      fmt(rows.reduce((a, row) => a + row.memoryTokens, 0) / rows.length, 0),
      `${fmt(quantile(rows.map(standaloneLatencyMs), 0.5), 0)} / ${fmt(
        quantile(rows.map(standaloneLatencyMs), 0.95),
        0,
      )}`,
      fallbacks.length
        ? pct(fallbacks.filter((row) => row.info!.fallback).length / fallbacks.length)
        : "-",
      String(retrieval.filter((row) => row.condition === condition && row.error).length),
    ];
  });
  lines.push(
    table(
      [
        "condition",
        "n (with gold)",
        "R@1",
        "R@3",
        "R@5",
        "R@10",
        "recall of selection [CI]",
        "all evidence shown",
        "precision [CI]",
        "MRR",
        "entries shown",
        "memory tokens",
        "selector ms p50 / p95",
        "fallback",
        "errors",
      ],
      retrievalRows,
    ),
    "",
  );

  const pairedRetrieval = (a: string, b: string) => {
    const left = new Map(withGold(rowsOf(a)).map((row) => [row.itemId, row]));
    const pairs = withGold(rowsOf(b))
      .filter((row) => left.has(row.itemId))
      .map((row) => [left.get(row.itemId)!, row] as const);
    const recall = (row: RetrievalRow) =>
      recallAtK(row.selectedSources, row.goldInCorpus, Number.POSITIVE_INFINITY);
    return pairedBootstrap(
      pairs.map(([x]) => recall(x)),
      pairs.map(([, y]) => recall(y)),
      { clusters: pairs.map(([x]) => x.group), iterations: ITERATIONS },
    );
  };
  for (const [name, family] of [
    ["H2: Laya rerank vs other selectors", PREREGISTERED.h2],
    ["H2 (exploratory): Laya probability rerank vs other selectors", PREREGISTERED.h2prob],
    ["H4: hybrid candidates vs lexical", PREREGISTERED.h4],
  ] as const) {
    const present = family.filter(([a, b]) => conditions.includes(a) && conditions.includes(b));
    if (!present.length) continue;
    const results = present.map(([a, b]) => pairedRetrieval(a, b));
    const adjusted = holm(results.map((r) => r.p));
    lines.push(
      `### ${name} (recall of the shown selection, paired)`,
      "",
      table(
        ["comparison", "pairs", "difference [CI]", "p", "p (Holm)"],
        present.map(([a, b], i) => [
          `${a} - ${b}`,
          String(results[i]!.n),
          ci(results[i]!),
          fmt(results[i]!.p, 4),
          fmt(adjusted[i]!, 4),
        ]),
      ),
      "",
    );
  }

  lines.push(...layaSignalSection(ok, conditions));

  // Stage 2: end to end.
  const answered = [...answers.values()].filter((row) => !row.error);
  if (answered.length) {
    const selection = new Map(ok.map((row) => [rowKey(row), row]));
    const group = (row: { condition: string; itemId: string }) =>
      selection.get(rowKey(row))?.group ?? row.itemId;
    const verdict = (row: AnswerRow) => judgments.get(rowKey(row))?.verdict;
    const answerConditions = conditions.filter((c) => answered.some((row) => row.condition === c));
    lines.push("## Stage 2: end to end", "");
    lines.push(
      table(
        [
          "condition",
          "answered",
          "judged",
          "accuracy [CI]",
          "prompt tokens (model count)",
          "over context",
          "TTFT ms p50",
          "answer ms p50 / p95",
          "selector + answer ms p50 / p95",
        ],
        answerConditions.map((condition) => {
          const rows = answered.filter((row) => row.condition === condition);
          const judged = rows.filter((row) => typeof verdict(row) === "boolean");
          const total = rows.map(
            (row) => row.totalMs + selectionLatency(selection.get(rowKey(row))),
          );
          return [
            condition,
            String(rows.length),
            String(judged.length),
            judged.length
              ? ci(
                  bootstrapMean(
                    judged.map((row) => Number(verdict(row))),
                    { clusters: judged.map(group), iterations: ITERATIONS },
                  ),
                )
              : "-",
            fmt(rows.reduce((a, row) => a + row.promptTokens, 0) / rows.length, 0),
            String(rows.filter((row) => row.overContext).length),
            fmt(
              quantile(
                rows.map((row) => row.ttftMs),
                0.5,
              ),
              0,
            ),
            `${fmt(
              quantile(
                rows.map((row) => row.totalMs),
                0.5,
              ),
              0,
            )} / ${fmt(
              quantile(
                rows.map((row) => row.totalMs),
                0.95,
              ),
              0,
            )}`,
            `${fmt(quantile(total, 0.5), 0)} / ${fmt(quantile(total, 0.95), 0)}`,
          ];
        }),
      ),
      "",
    );

    const categories = [...new Set(ok.map((row) => row.category))].sort();
    if (categories.length > 1 && judgments.size) {
      lines.push(
        "### Accuracy by category",
        "",
        table(
          ["condition", ...categories],
          answerConditions.map((condition) => [
            condition,
            ...categories.map((category) => {
              const rows = answered.filter(
                (row) =>
                  row.condition === condition &&
                  selection.get(rowKey(row))?.category === category &&
                  typeof verdict(row) === "boolean",
              );
              return rows.length
                ? `${pct(rows.filter((row) => verdict(row)).length / rows.length)} (${rows.length})`
                : "-";
            }),
          ]),
        ),
        "",
      );
    }

    if (answerConditions.includes("full")) {
      const full = new Map(
        answered.filter((row) => row.condition === "full").map((row) => [row.itemId, row]),
      );
      const h1 = PREREGISTERED.h1.filter((c) => answerConditions.includes(c));
      const rows = h1.map((condition) => {
        const pairs = answered
          .filter((row) => row.condition === condition && full.has(row.itemId))
          .map((row) => [row, full.get(row.itemId)!] as const)
          .filter(([a, b]) => typeof verdict(a) === "boolean" && typeof verdict(b) === "boolean");
        const clusters = pairs.map(([a]) => group(a));
        const tokens = bootstrapRatio(
          pairs.map(([a]) => a.promptTokens),
          pairs.map(([, b]) => b.promptTokens),
          { clusters, iterations: ITERATIONS },
        );
        const accuracy = pairedBootstrap(
          pairs.map(([a]) => Number(verdict(a))),
          pairs.map(([, b]) => Number(verdict(b))),
          { clusters, iterations: ITERATIONS },
        );
        const { b, c } = discordant(
          pairs.map(([a]) => verdict(a) === true),
          pairs.map(([, y]) => verdict(y) === true),
        );
        const mcnemar = mcnemarExact(b, c);
        const latency = pairedBootstrap(
          pairs.map(([a]) => a.totalMs + selectionLatency(selection.get(rowKey(a)))),
          pairs.map(([, y]) => y.totalMs),
          { clusters, iterations: ITERATIONS },
        );
        const warmPairs = pairs.filter(([, y]) => y.warmTotalMs !== undefined);
        const warmLatency = pairedBootstrap(
          warmPairs.map(([a]) => a.totalMs + selectionLatency(selection.get(rowKey(a)))),
          warmPairs.map(([, y]) => y.warmTotalMs!),
          { clusters: warmPairs.map(([a]) => group(a)), iterations: ITERATIONS },
        );
        const reduced = 1 - tokens.high >= PREREGISTERED.tokenReduction;
        const nonInferior = accuracy.low > -PREREGISTERED.accuracyMargin;
        return {
          condition,
          n: pairs.length,
          tokens,
          accuracy,
          mcnemar,
          latency,
          warmLatency,
          b,
          c,
          reduced,
          nonInferior,
        };
      });
      if (rows.length) {
        const adjusted = holm(rows.map((r) => r.mcnemar.p));
        lines.push(
          "### H1: selection vs full memory (paired)",
          "",
          `Supported for a condition when the upper CI bound of the prompt-token ratio is at most ${1 - PREREGISTERED.tokenReduction} AND the lower CI bound of the accuracy difference is above -${PREREGISTERED.accuracyMargin * 100} points.`,
          "",
          table(
            [
              "condition",
              "pairs",
              "prompt-token ratio [CI]",
              "accuracy difference [CI]",
              "only selection right / only full right",
              "McNemar p (Holm)",
              "time difference vs full, cold prefix, ms [CI]",
              "vs full with cached prefix, ms [CI]",
              "H1 supported",
            ],
            rows.map((r, i) => [
              r.condition,
              String(r.n),
              ci(r.tokens),
              ci(r.accuracy),
              `${r.b} / ${r.c}`,
              `${fmt(r.mcnemar.p, 4)} (${fmt(adjusted[i]!, 4)})`,
              ci(r.latency, 0),
              ci(r.warmLatency, 0),
              r.n ? (r.reduced && r.nonInferior ? "yes" : "no") : "-",
            ]),
          ),
          "",
        );
      }
    }
  }

  const warm = answered.filter((row) => row.warmTotalMs !== undefined);
  if (warm.length)
    lines.push(
      `Full memory with its prefix already cached (the same request repeated at once, as in a later turn of a chat whose memory did not change): TTFT p50 ${fmt(
        quantile(
          warm.map((row) => row.warmTtftMs!),
          0.5,
        ),
        0,
      )} ms, answer p50 ${fmt(
        quantile(
          warm.map((row) => row.warmTotalMs!),
          0.5,
        ),
        0,
      )} ms. Every other number is measured with no cached prefix.`,
      "",
    );
  lines.push(resources(runDir), "");
  const labels = path.join(runDir, "judge-labels.jsonl");
  if (existsSync(labels)) lines.push(judgeAgreement(labels, judgments), "");
  return lines.join("\n");
}

/** The judge of the most recent invocation that ran the judge stage. */
type Judge = { model: string; placeholder: boolean };
type Invocation = { options: { judge?: Judge } };

function lastJudge(runDir: string): Judge | undefined {
  const dir = path.join(runDir, "invocations");
  return readdirSync(dir)
    .sort()
    .map(
      (file) =>
        (JSON.parse(readFileSync(path.join(dir, file), "utf8")) as Invocation).options.judge,
    )
    .filter((judge): judge is Judge => Boolean(judge))
    .at(-1);
}

/** Memory use from the last invocation: Ollama's own model sizes, and sampled peak RSS. */
function resources(runDir: string): string {
  const dir = path.join(runDir, "invocations");
  const last = readdirSync(dir).sort().at(-1);
  if (!last) return "";
  const invocation = JSON.parse(readFileSync(path.join(dir, last), "utf8")) as {
    peakResidentMB?: Record<string, number>;
    ollamaLoaded?: Array<{ name: string; sizeMB: number; vramMB: number; context?: number }>;
    embeddingIndexMs?: number;
  };
  return [
    "## Resources (last invocation)",
    "",
    `- Models loaded in Ollama: ${(invocation.ollamaLoaded ?? []).map((m) => `${m.name} ${m.sizeMB} MB (${m.vramMB} MB on GPU, context ${m.context ?? "?"})`).join("; ") || "none"}`,
    `- Peak resident memory sampled each second (MB; on Apple silicon GPU memory is not all counted): ${JSON.stringify(invocation.peakResidentMB ?? {})}`,
    `- Embedding index build time (documents, not per turn): ${fmt((invocation.embeddingIndexMs ?? 0) / 1000, 1)} s`,
  ].join("\n");
}

/** Agreement between the judge and the owner's hand labels on a blind sample. */
export function judgeAgreement(file: string, judgments: Map<string, JudgmentRow>): string {
  const labelled = readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(
      (line) =>
        JSON.parse(line) as {
          condition: string;
          itemId: string;
          human: boolean | null;
          labeller?: string;
        },
    )
    .filter((row) => typeof row.human === "boolean");
  const pairs = labelled
    .map((row) => [row.human!, judgments.get(rowKey(row))?.verdict] as const)
    .filter((pair): pair is readonly [boolean, boolean] => typeof pair[1] === "boolean");
  const agree = pairs.filter(([h, j]) => h === j).length;
  const labellers = [...new Set(labelled.map((row) => row.labeller ?? "unspecified"))].join(", ");
  return [
    "## Judge agreement",
    "",
    `${pairs.length} hand-labelled answers (labelled by: ${labellers}); agreement ${pct(agree / pairs.length)}, Cohen's kappa ${fmt(
      cohenKappa(
        pairs.map(([h]) => h),
        pairs.map(([, j]) => j),
      ),
    )}. The plan requires kappa >= 0.8 on >= 100 labels before accuracy is reported.`,
  ].join("\n");
}

export function writeReport(runDir: string): string {
  const file = path.join(runDir, "report.md");
  writeFileSync(file, analyze(runDir));
  return file;
}
