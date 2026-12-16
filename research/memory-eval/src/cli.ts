import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { writeReport } from "./analyze/analyze.js";
import { PRODUCT_DECISION_DEADLINE_MS } from "./clients/decisions.js";
import { loadDataset } from "./datasets/load.js";
import { exportRelevance } from "./datasets/relevance-export.js";
import type { SourceName } from "./datasets/sources.js";
import { download, SOURCES } from "./datasets/sources.js";
import type { DatasetName } from "./datasets/types.js";
import { DATASETS } from "./datasets/types.js";
import type { Condition } from "./memory/selectors.js";
import { CONDITIONS } from "./memory/selectors.js";
import { seededShuffle } from "./metrics/stats.js";
import { positiveInt } from "./run/options.js";
import { run } from "./run/runner.js";
import type { AnswerRow } from "./run/store.js";
import { JsonlTable } from "./run/store.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUDY = path.resolve(HERE, "..");
const ROOT = path.resolve(STUDY, "../..");

const USAGE = `Usage: pnpm exec tsx research/memory-eval/src/cli.ts <command> [options]

Commands:
  download --dataset locomo|longmemeval-s      fetch a public dataset into data/raw (pinned, hash-checked)
  run --dataset <name> --conditions a,b,c ...  run (or resume) a study into runs/<run>/
  analyze --run <id>                           write runs/<run>/report.md
  judge-sample --run <id> [--n 100]            write a blind sample for hand labelling
  export-relevance --dataset locomo --split train|test [--out <file>]
                                               relevance pairs for training, split by conversation

Datasets: ${DATASETS.join(", ")}
Conditions: ${CONDITIONS.join(", ")}

Run options (defaults in brackets):
  --run <id>                 run directory name [<dataset>-<model>-s<seed>]
  --stages retrieval,answer,judge [retrieval]
  --split dev|test|all [all]  --limit <n> --seed <n> [1] --categories a,b --include-adversarial
  --k <n> [5]  --budget-tokens <n> [1000]
  --model <ollama chat model> [qwen3:1.7b]  --num-ctx <n> [16384]  --think  --max-answer-tokens [256]
  --embed-model <ollama embedding model> [qwen3-embedding:0.6b]  --ollama-url [http://127.0.0.1:11434]
  --reranker-url <url>       rerank endpoint for hybrid-ce
  --decisions laya|stub [laya]  --laya-url [http://127.0.0.1:8123]
  --decision-deadline-ms <n> [1500, the product's]  deadline of the -prob conditions' Laya calls; use
                             10000 to measure quality without timeouts (the product conditions keep 1500)
  --judge-url <OpenAI-compatible base url> --judge-model <model> --judge-extra '<json>' --judge-placeholder
`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dataset: { type: "string" },
    conditions: { type: "string" },
    run: { type: "string" },
    stages: { type: "string", default: "retrieval" },
    limit: { type: "string" },
    seed: { type: "string", default: "1" },
    split: { type: "string", default: "all" },
    categories: { type: "string" },
    "include-adversarial": { type: "boolean", default: false },
    k: { type: "string", default: "5" },
    "budget-tokens": { type: "string", default: "1000" },
    model: { type: "string", default: "qwen3:1.7b" },
    "num-ctx": { type: "string", default: "16384" },
    think: { type: "boolean", default: false },
    "max-answer-tokens": { type: "string", default: "256" },
    "embed-model": { type: "string", default: "qwen3-embedding:0.6b" },
    "ollama-url": { type: "string", default: "http://127.0.0.1:11434" },
    "reranker-url": { type: "string" },
    decisions: { type: "string", default: "laya" },
    "laya-url": { type: "string", default: "http://127.0.0.1:8123" },
    "decision-deadline-ms": { type: "string", default: String(PRODUCT_DECISION_DEADLINE_MS) },
    out: { type: "string" },
    "judge-url": { type: "string" },
    "judge-model": { type: "string" },
    "judge-extra": { type: "string" },
    "judge-placeholder": { type: "boolean", default: false },
    n: { type: "string", default: "100" },
    "data-dir": { type: "string", default: path.join(STUDY, "data") },
    "runs-dir": { type: "string", default: path.join(STUDY, "runs") },
    help: { type: "boolean", default: false },
  },
});

function list<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  name: string,
): T[] {
  const items = (value ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const bad = items.filter((item) => !allowed.includes(item as T));
  if (bad.length)
    throw new Error(`Unknown ${name}: ${bad.join(", ")}. Allowed: ${allowed.join(", ")}`);
  return items as T[];
}

const runDir = () => {
  if (!values.run) throw new Error("--run is required");
  return path.join(values["runs-dir"], values.run);
};

async function main() {
  const [command] = positionals;
  if (!command || values.help) {
    process.stdout.write(USAGE);
    return;
  }
  if (command === "download") {
    const source = values.dataset as SourceName;
    if (!(source in SOURCES))
      throw new Error(`Download one of: ${Object.keys(SOURCES).join(", ")}`);
    const result = await download(values["data-dir"], source);
    process.stdout.write(
      `${result.file}\nsha256 ${result.sha256}\nlicense ${SOURCES[source].license}\n`,
    );
    return;
  }
  if (command === "run") {
    const dataset = list(values.dataset, DATASETS, "dataset")[0];
    if (!dataset) throw new Error("--dataset is required");
    const conditions = list<Condition>(values.conditions, CONDITIONS, "condition");
    if (!conditions.length) throw new Error("--conditions is required");
    const seed = Number(values.seed);
    const judge =
      values["judge-url"] && values["judge-model"]
        ? {
            url: values["judge-url"],
            model: values["judge-model"],
            placeholder: values["judge-placeholder"],
            ...(values["judge-extra"]
              ? { extra: JSON.parse(values["judge-extra"]) as Record<string, unknown> }
              : {}),
          }
        : undefined;
    await run({
      root: ROOT,
      runsDir: values["runs-dir"],
      dataDir: values["data-dir"],
      runId: values.run ?? `${dataset}-${values.model.replace(/[^\w.-]+/g, "_")}-s${seed}`,
      dataset: dataset as DatasetName,
      conditions,
      stages: list(values.stages, ["retrieval", "answer", "judge"] as const, "stage"),
      ...(values.limit ? { limit: Number(values.limit) } : {}),
      seed,
      split: list(values.split, ["dev", "test", "all"] as const, "split")[0] ?? "all",
      ...(values.categories ? { categories: values.categories.split(",") } : {}),
      includeAdversarial: values["include-adversarial"],
      k: Number(values.k),
      budgetTokens: Number(values["budget-tokens"]),
      ollamaUrl: values["ollama-url"],
      chatModel: values.model,
      embedModel: values["embed-model"],
      numCtx: Number(values["num-ctx"]),
      think: values.think,
      maxAnswerTokens: Number(values["max-answer-tokens"]),
      rerankerUrl: values["reranker-url"],
      decisions: { kind: values.decisions === "stub" ? "stub" : "laya", url: values["laya-url"] },
      decisionDeadlineMs: positiveInt(values["decision-deadline-ms"], "--decision-deadline-ms"),
      judge,
    });
    return;
  }
  if (command === "analyze") {
    process.stdout.write(`${writeReport(runDir())}\n`);
    return;
  }
  if (command === "judge-sample") {
    const dir = runDir();
    const out = path.join(dir, "judge-labels.jsonl");
    if (existsSync(out)) throw new Error(`${out} exists; label it or move it away first.`);
    const config = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8")) as {
      identity: { dataset: DatasetName };
    };
    const { items } = await loadDataset(config.identity.dataset, {
      dataDir: values["data-dir"],
      includeAdversarial: true,
    });
    const byId = new Map(items.map((item) => [item.id, item]));
    const answers = [...new JsonlTable<AnswerRow>(dir, "answers").all().values()].filter(
      (row) => !row.error,
    );
    // Blind: the judge's verdict is not in the file, and conditions are mixed in random order.
    const sample = seededShuffle(answers, Number(values.seed)).slice(0, Number(values.n));
    writeFileSync(
      out,
      sample
        .map((row) => {
          const item = byId.get(row.itemId)!;
          return JSON.stringify({
            condition: row.condition,
            itemId: row.itemId,
            question: item.question,
            questionDate: item.questionDate,
            gold: item.answer,
            response: row.response,
            human: null,
            labeller: "",
          });
        })
        .join("\n") + "\n",
    );
    process.stdout.write(
      `${out}\nSet "human" to true (correct) or false (wrong) on each line and "labeller" to who labelled it, then run analyze.\n`,
    );
    return;
  }
  if (command === "export-relevance") {
    const dataset = list(values.dataset, DATASETS, "dataset")[0];
    if (!dataset) throw new Error("--dataset is required");
    const split = list(
      values.split === "all" ? "" : values.split,
      ["train", "test"] as const,
      "split",
    )[0];
    if (!split) throw new Error("--split train|test is required");
    const out =
      values.out ?? path.join(values["data-dir"], "relevance", `${dataset}-${split}.jsonl`);
    const { items, sha256 } = await loadDataset(dataset, {
      dataDir: values["data-dir"],
      includeAdversarial: false,
    });
    const summary = exportRelevance(items, { split, out, datasetSha256: sha256 });
    process.stdout.write(`${out}\n${JSON.stringify(summary)}\n`);
    return;
  }
  throw new Error(`Unknown command ${command}\n\n${USAGE}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
