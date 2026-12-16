import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AdapterContext } from "@lares/adapter-kit";
import { estimateTextTokens } from "@lares/adapters/context-selection";
import { buildAgentMemoryPrompt } from "@lares/adapters/memory-context-prompt";
import type { MemoryEntry } from "@lares/adapters/memory-index";
import { documentsWithEntries, entryKey } from "@lares/adapters/memory-index";
import { MEMORY_RELEVANCE_VERSION } from "@lares/adapters/memory-relevance-prompt";
import { createDecisions, decisionEngineHealth, RecordingDecisions } from "../clients/decisions.js";
import { Ollama } from "../clients/ollama.js";
import { chatCompletion } from "../clients/openai-compatible.js";
import type { Split } from "../datasets/load.js";
import { loadDataset, sampleItems } from "../datasets/load.js";
import type { DatasetName, EvalItem } from "../datasets/types.js";
import type { BuiltCorpus } from "../memory/corpus.js";
import { buildCorpus } from "../memory/corpus.js";
import { DecisionCache } from "../memory/decision-cache.js";
import { EmbeddingIndex } from "../memory/embeddings.js";
import type { Condition, SelectorDeps } from "../memory/selectors.js";
import { NEEDS, pack, runSelector } from "../memory/selectors.js";
import { seededShuffle } from "../metrics/stats.js";
import {
  ANSWER_PROMPT_VERSION,
  answerSystemPrompt,
  answerUserPrompt,
} from "../prompts/answer.prompt.js";
import {
  JUDGE_RUBRIC_VERSION,
  JUDGE_SYSTEM_PROMPT,
  judgeUserPrompt,
} from "../prompts/judge.prompt.js";
import { MODEL_SELECTION_PROMPT_VERSION } from "../prompts/selection.prompt.js";
import { codeVersion, hardware, MemorySampler, packageVersions } from "./environment.js";
import type { AnswerRow, JudgmentRow, RetrievalRow } from "./store.js";
import { JsonlTable, rowKey } from "./store.js";

export type RunOptions = {
  root: string;
  runsDir: string;
  dataDir: string;
  runId: string;
  dataset: DatasetName;
  conditions: Condition[];
  stages: Array<"retrieval" | "answer" | "judge">;
  limit?: number;
  split: Split;
  seed: number;
  categories?: string[];
  includeAdversarial: boolean;
  k: number;
  budgetTokens: number;
  ollamaUrl: string;
  chatModel: string;
  embedModel: string;
  numCtx: number;
  think: boolean;
  maxAnswerTokens: number;
  rerankerUrl?: string;
  decisions: { kind: "laya" | "stub"; url: string };
  /**
   * Deadline of the `-prob` conditions' decision calls. Not part of the run's identity (it changes
   * how long a call may take, not what is asked), so each row records the one it used.
   */
  decisionDeadlineMs: number;
  judge?: { url: string; model: string; extra?: Record<string, unknown>; placeholder: boolean };
};

/** Settings that change results: a run directory refuses to mix rows made with different ones. */
function identity(options: RunOptions) {
  return {
    dataset: options.dataset,
    seed: options.seed,
    split: options.split,
    categories: options.categories ?? null,
    includeAdversarial: options.includeAdversarial,
    k: options.k,
    budgetTokens: options.budgetTokens,
    chatModel: options.chatModel,
    embedModel: options.embedModel,
    numCtx: options.numCtx,
    think: options.think,
    maxAnswerTokens: options.maxAnswerTokens,
    decisions: options.decisions.kind,
    prompts: {
      answer: ANSWER_PROMPT_VERSION,
      memoryRelevance: MEMORY_RELEVANCE_VERSION,
      modelSelection: MODEL_SELECTION_PROMPT_VERSION,
    },
  };
}

const log = (message: string) =>
  process.stderr.write(`${new Date().toISOString().slice(11, 19)} ${message}\n`);

export async function run(options: RunOptions): Promise<void> {
  const dir = path.join(options.runsDir, options.runId);
  mkdirSync(path.join(dir, "invocations"), { recursive: true });
  const configFile = path.join(dir, "config.json");
  const wanted = identity(options);
  if (existsSync(configFile)) {
    const saved = JSON.parse(readFileSync(configFile, "utf8")) as { identity: unknown };
    if (JSON.stringify(saved.identity) !== JSON.stringify(wanted))
      throw new Error(
        `runs/${options.runId} was made with other settings:\n${JSON.stringify(saved.identity, null, 2)}\nUse a new --run id.`,
      );
  }

  const ollama = new Ollama(options.ollamaUrl);
  // Answers and judgments reuse the stored selections: only a retrieval stage needs the servers.
  const needs = new Set(
    options.stages.includes("retrieval")
      ? options.conditions.flatMap((condition) => NEEDS[condition])
      : [],
  );
  const { items: all, sha256 } = await loadDataset(options.dataset, options);
  const items = sampleItems(all, options);
  log(
    `${options.dataset}: ${items.length} of ${all.length} questions, conditions ${options.conditions.join(", ")}`,
  );

  const decisionHealth =
    needs.has("decisions") && options.decisions.kind === "laya"
      ? await decisionEngineHealth(options.decisions.url)
      : undefined;
  if (needs.has("decisions") && options.decisions.kind === "laya" && !decisionHealth)
    throw new Error(
      `No decision engine answers at ${options.decisions.url}/health. Start laya-serve, or pass --decisions stub for a plumbing check.`,
    );

  const saved = existsSync(configFile)
    ? (JSON.parse(readFileSync(configFile, "utf8")) as {
        latest?: { versions?: Record<string, unknown> };
      })
    : undefined;
  const invocation = {
    startedAt: new Date().toISOString(),
    options: { ...options, root: undefined, runsDir: undefined, dataDir: undefined },
    datasetSha256: sha256,
    code: await codeVersion(options.root),
    hardware: await hardware(),
    versions: {
      // A staged run starts one server at a time: keep the health an earlier invocation saw.
      ...saved?.latest?.versions,
      ...Object.fromEntries(
        Object.entries({
          ...packageVersions(options.root),
          ollama: await ollama.version(),
          chatModel: await ollama.show(options.chatModel),
          embedModel: needs.has("embed") ? await ollama.show(options.embedModel) : undefined,
          decisionEngine: decisionHealth,
          reranker:
            needs.has("rerank") && options.rerankerUrl
              ? await fetch(`${options.rerankerUrl.replace(/\/+$/, "")}/health`)
                  .then((r) => r.json())
                  .catch(() => undefined)
              : undefined,
        }).filter(([, value]) => value !== undefined),
      ),
    },
    judgeRubric: JUDGE_RUBRIC_VERSION,
  };
  // Atomic: a crash while writing must not leave a config.json that blocks the resume.
  writeFileSync(
    `${configFile}.tmp`,
    JSON.stringify({ identity: wanted, latest: invocation }, null, 2),
  );
  renameSync(`${configFile}.tmp`, configFile);
  const invocationFile = path.join(
    dir,
    "invocations",
    `${invocation.startedAt.replace(/[:.]/g, "-")}.json`,
  );
  writeFileSync(invocationFile, JSON.stringify(invocation, null, 2));

  const sampler = new MemorySampler();
  sampler.start();
  const deps: SelectorDeps = {
    ollama,
    embeddings: needs.has("embed")
      ? new EmbeddingIndex(
          ollama,
          options.embedModel,
          path.join(options.dataDir, "cache", "embeddings"),
        )
      : undefined,
    rerankerUrl: options.rerankerUrl,
    decisions: needs.has("decisions")
      ? new RecordingDecisions(await createDecisions(options.decisions.kind, options.decisions.url))
      : undefined,
    probe: needs.has("decisions")
      ? new RecordingDecisions(
          await createDecisions(options.decisions.kind, options.decisions.url, {
            deadlineMs: options.decisionDeadlineMs,
          }),
        )
      : undefined,
    decisionDeadlineMs: options.decisionDeadlineMs,
    chatModel: options.chatModel,
    numCtx: options.numCtx,
    seed: options.seed,
    think: options.think,
    context: context(),
  };
  if (needs.has("rerank") && !options.rerankerUrl)
    throw new Error("hybrid-ce needs --reranker-url");

  const corpora = new Map<string, BuiltCorpus>();
  const corpusOf = (item: EvalItem) => {
    let built = corpora.get(item.corpus.id);
    if (!built) {
      built = buildCorpus(item.corpus);
      corpora.set(item.corpus.id, built);
    }
    return built;
  };

  try {
    await warmUp(options, deps, needs);
    const retrieval = new JsonlTable<RetrievalRow>(dir, "retrieval");
    if (options.stages.includes("retrieval"))
      await retrievalStage(options, items, corpusOf, deps, retrieval);
    const selections = retrieval.all();
    const answers = new JsonlTable<AnswerRow>(dir, "answers");
    if (options.stages.includes("answer"))
      await answerStage(options, items, corpusOf, ollama, selections, answers);
    if (options.stages.includes("judge")) {
      if (!options.judge) throw new Error("The judge stage needs --judge-url and --judge-model");
      await judgeStage(options, items, answers, new JsonlTable<JudgmentRow>(dir, "judgments"));
    }
  } finally {
    sampler.stop();
    const loaded = await ollama.loaded();
    writeFileSync(
      invocationFile,
      JSON.stringify(
        {
          ...invocation,
          finishedAt: new Date().toISOString(),
          peakResidentMB: sampler.peakMB,
          ollamaLoaded: loaded.map((m) => ({
            name: m.name,
            sizeMB: Math.round(m.size / 1e6),
            vramMB: Math.round(m.size_vram / 1e6),
            context: m.context_length,
          })),
          embeddingIndexMs: deps.embeddings?.indexMs,
        },
        null,
        2,
      ),
    );
  }
}

function context(): AdapterContext {
  return {
    operationId: "memory-eval",
    traceId: "memory-eval",
    userId: "eval",
    spaceId: "eval",
    signal: new AbortController().signal,
  };
}

/** Loads every model once so no item's latency pays for a cold start. */
async function warmUp(options: RunOptions, deps: SelectorDeps, needs: Set<string>) {
  if (needs.has("embed")) await deps.embeddings!.query("warm up");
  if (needs.has("chat") || options.stages.includes("answer"))
    await deps.ollama.chat({
      model: options.chatModel,
      messages: [{ role: "user", content: "Hi" }],
      numCtx: options.numCtx,
      seed: options.seed,
      think: options.think,
      maxTokens: 1,
    });
  if (needs.has("decisions"))
    await deps
      .decisions!.decide(
        {
          state: { message: "warm up" },
          questions: {
            q: { type: "choice", instructions: "Warm up", criteria: { a: "a", b: "b" } },
          },
        },
        deps.context,
      )
      .catch(() => undefined);
  deps.decisions?.take();
}

/** Conditions in a different seeded order per item, so drift and cache warmth hit all alike. */
function orderFor(conditions: Condition[], item: EvalItem, seed: number): Condition[] {
  let hash = seed;
  for (const char of item.id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return seededShuffle(conditions, hash);
}

function renderMemory(corpus: BuiltCorpus, chosen: MemoryEntry[] | "all"): string | undefined {
  const documents =
    chosen === "all"
      ? corpus.documents
      : documentsWithEntries(corpus.documents, new Set(chosen.map(entryKey)));
  return buildAgentMemoryPrompt(documents, Number.MAX_SAFE_INTEGER).text;
}

async function retrievalStage(
  options: RunOptions,
  items: EvalItem[],
  corpusOf: (item: EvalItem) => BuiltCorpus,
  deps: SelectorDeps,
  table: JsonlTable<RetrievalRow>,
) {
  const done = table.done();
  // Loaded once, so a resumed run reuses the calls an earlier invocation (or crash) left behind.
  const cache = new DecisionCache(path.dirname(table.file));
  let count = 0;
  for (const item of items) {
    count += 1;
    const corpus = corpusOf(item);
    for (const condition of orderFor(options.conditions, item, options.seed)) {
      if (done.has(rowKey({ condition, itemId: item.id }))) continue;
      const base = {
        condition,
        itemId: item.id,
        dataset: item.dataset,
        group: item.group,
        category: item.category,
        abstention: item.abstention,
        gold: item.evidence,
        goldInCorpus: item.evidence.filter((id) => corpus.sources.has(id)),
        corpusEntries: corpus.entries.length,
      };
      try {
        const indexBefore = deps.embeddings?.indexMs ?? 0;
        const started = performance.now();
        const ranked = await runSelector(condition, corpus, item.question, {
          ...deps,
          ...(cache && { shared: { cache, itemId: item.id } }),
        });
        const latencyMs =
          performance.now() - started - ((deps.embeddings?.indexMs ?? 0) - indexBefore);
        const chosen = ranked.final
          ? ranked.entries
          : pack(ranked.entries, options.k, options.budgetTokens);
        const sources = (list: MemoryEntry[]) => list.map((entry) => corpus.itemOf(entry).sources);
        table.append({
          ...base,
          rankedSources: sources(ranked.entries.slice(0, 20)),
          selected: chosen.map((entry) => corpus.itemOf(entry).id),
          selectedSources: sources(chosen),
          memoryTokens: estimateTextTokens(
            renderMemory(corpus, condition === "full" ? "all" : chosen) ?? "",
          ),
          latencyMs,
          ...(ranked.info ? { info: ranked.info } : {}),
        });
      } catch (error) {
        log(`retrieval ${condition} ${item.id} failed: ${String(error)}`);
        table.append({
          ...base,
          rankedSources: [],
          selected: [],
          selectedSources: [],
          memoryTokens: 0,
          latencyMs: 0,
          error: String(error),
        });
      }
    }
    if (count % 10 === 0) log(`retrieval: ${count}/${items.length}`);
  }
}

async function answerStage(
  options: RunOptions,
  items: EvalItem[],
  corpusOf: (item: EvalItem) => BuiltCorpus,
  ollama: Ollama,
  selections: Map<string, RetrievalRow>,
  table: JsonlTable<AnswerRow>,
) {
  const done = table.done();
  let count = 0;
  for (const item of items) {
    count += 1;
    if (item.answer === undefined) continue;
    const corpus = corpusOf(item);
    const byId = new Map(corpus.entries.map((entry) => [corpus.itemOf(entry).id, entry]));
    for (const condition of orderFor(options.conditions, item, options.seed)) {
      const key = rowKey({ condition, itemId: item.id });
      const selection = selections.get(key);
      if (done.has(key) || !selection || selection.error) continue;
      const memory = renderMemory(
        corpus,
        condition === "full" ? "all" : selection.selected.map((id) => byId.get(id)!),
      );
      // A tag unique to this request heads the prompt, so no answer reuses the KV cache of the
      // one before it (conditions run in shuffled order, so a reused prefix would favor some).
      const tag = createHash("sha256").update(`${options.seed}|${key}`).digest("hex").slice(0, 8);
      const system = answerSystemPrompt(memory, tag);
      const user = answerUserPrompt(item.question, item.questionDate);
      const promptEstimate = estimateTextTokens(system + user);
      const base = {
        condition,
        itemId: item.id,
        model: options.chatModel,
        promptEstimate,
        overContext: promptEstimate > options.numCtx - options.maxAnswerTokens,
      };
      try {
        const ask = () =>
          ollama.chat({
            model: options.chatModel,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            numCtx: options.numCtx,
            seed: options.seed,
            think: options.think,
            maxTokens: options.maxAnswerTokens,
          });
        const reply = await ask();
        // Full memory stays the same from turn to turn, so a real chat reuses its cached prefix
        // after the first turn: the same request again measures that warm case.
        const warm = condition === "full" ? await ask() : undefined;
        table.append({
          ...base,
          response: reply.text.trim(),
          ttftMs: reply.ttftMs,
          totalMs: reply.totalMs,
          promptTokens: reply.promptTokens,
          outputTokens: reply.outputTokens,
          loadMs: reply.loadMs,
          ...(warm ? { warmTtftMs: warm.ttftMs, warmTotalMs: warm.totalMs } : {}),
        });
      } catch (error) {
        log(`answer ${condition} ${item.id} failed: ${String(error)}`);
        table.append({
          ...base,
          response: "",
          ttftMs: 0,
          totalMs: 0,
          promptTokens: 0,
          outputTokens: 0,
          loadMs: 0,
          error: String(error),
        });
      }
    }
    if (count % 10 === 0) log(`answers: ${count}/${items.length}`);
  }
}

/** The judge's verdict field, or null when the reply is not the asked-for JSON. */
export function parseVerdict(text: string): { verdict: boolean | null; reason: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as { verdict?: string; reason?: string };
    const verdict = parsed.verdict?.toUpperCase();
    return {
      verdict: verdict === "CORRECT" ? true : verdict === "WRONG" ? false : null,
      reason: parsed.reason ?? "",
    };
  } catch {
    return { verdict: null, reason: text.slice(0, 200) };
  }
}

async function judgeStage(
  options: RunOptions,
  items: EvalItem[],
  answers: JsonlTable<AnswerRow>,
  table: JsonlTable<JudgmentRow>,
) {
  const judge = options.judge!;
  const existing = table.all();
  const byId = new Map(items.map((item) => [item.id, item]));
  let count = 0;
  for (const answer of answers.all().values()) {
    const item = byId.get(answer.itemId);
    if (!item || answer.error || !options.conditions.includes(answer.condition as Condition))
      continue;
    const previous = existing.get(rowKey(answer));
    if (
      previous &&
      !previous.error &&
      previous.verdict !== null &&
      previous.judgeModel === judge.model &&
      previous.rubricVersion === JUDGE_RUBRIC_VERSION
    )
      continue;
    const base = {
      condition: answer.condition,
      itemId: answer.itemId,
      judgeModel: judge.model,
      rubricVersion: JUDGE_RUBRIC_VERSION,
    };
    try {
      const text = await chatCompletion({
        baseUrl: judge.url,
        model: judge.model,
        system: JUDGE_SYSTEM_PROMPT,
        user: judgeUserPrompt({
          question: item.question,
          gold: item.answer ?? "",
          response: answer.response,
          questionDate: item.questionDate,
        }),
        seed: options.seed,
        extra: judge.extra,
      });
      table.append({ ...base, ...parseVerdict(text) });
    } catch (error) {
      table.append({ ...base, verdict: null, reason: "", error: String(error) });
    }
    count += 1;
    if (count % 20 === 0) log(`judged: ${count}`);
  }
}
