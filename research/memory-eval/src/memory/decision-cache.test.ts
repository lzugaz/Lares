import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastDecisionProvider, FastDecisionResult } from "@lares/adapter-kit";
import type { MemoryEntry } from "@lares/adapters/memory-index";
import { describe, expect, it } from "vitest";
import { collectSignal, layaSignalSection, standaloneLatencyMs } from "../analyze/laya-signal.js";
import { RecordingDecisions } from "../clients/decisions.js";
import type { RetrievalRow } from "../run/store.js";
import { buildCorpus } from "./corpus.js";
import { DecisionCache, requestHash } from "./decision-cache.js";
import { relevanceRequest } from "./probabilities.js";
import type { SelectorDeps } from "./selectors.js";
import { runSelector } from "./selectors.js";

const context = {
  operationId: "t",
  traceId: "t",
  userId: "u",
  spaceId: "s",
  signal: new AbortController().signal,
};
const entry = (text: string, line = 0) => ({
  entry: { scope: "member", path: "MEMORY.md", line, text } as unknown as MemoryEntry,
});
const pool = [entry("alpha note", 0), entry("beta note", 1)];
const tmp = () => mkdtempSync(path.join(tmpdir(), "decision-cache-"));

describe("requestHash", () => {
  const hash = (p = pool, q: { text: string; context?: string } = { text: "q" }, d = 10_000) =>
    requestHash(relevanceRequest(p, q), d);

  it("is equal for a byte-identical request", () => {
    expect(hash()).toBe(hash([entry("alpha note", 0), entry("beta note", 1)]));
  });

  it("differs for any change: message, earlier context, a question, question order, deadline", () => {
    const base = hash();
    expect(hash(pool, { text: "q2" })).not.toBe(base);
    expect(hash(pool, { text: "q", context: "earlier" })).not.toBe(base);
    expect(hash([entry("alpha note"), entry("beta note!", 1)])).not.toBe(base);
    expect(hash([pool[1]!, pool[0]!])).not.toBe(base);
    expect(hash(pool, { text: "q" }, 1_500)).not.toBe(base);
  });
});

describe("DecisionCache", () => {
  const answer = { value: "needed", probability: 0.9, abstain: false, route: "auto" };
  const value = {
    answers: [answer, undefined],
    calls: [{ ms: 1234, questions: 2, ok: true }],
  };

  it("hits only for the same item, family and hash", () => {
    const cache = new DecisionCache(tmp());
    cache.set("i1", "bm25", "h", value);
    expect(cache.get("i1", "bm25", "h")).toEqual(value);
    expect(cache.get("i2", "bm25", "h")).toBeUndefined();
    expect(cache.get("i1", "hybrid", "h")).toBeUndefined();
    expect(cache.get("i1", "bm25", "h2")).toBeUndefined();
  });

  it("survives a fresh load, keeping missing answers missing", () => {
    const dir = tmp();
    new DecisionCache(dir).set("i1", "hybrid", "h", value);
    const reloaded = new DecisionCache(dir);
    expect(reloaded.get("i1", "hybrid", "h")).toEqual(value);
    expect(reloaded.get("i1", "hybrid", "h")!.answers[1]).toBeUndefined();
  });

  it("tolerates a torn last line and keeps appending after it", () => {
    const dir = tmp();
    const first = new DecisionCache(dir);
    first.set("i1", "bm25", "h", value);
    appendFileSync(first.file, '{"itemId":"i2","family":"bm25","ha');
    const reloaded = new DecisionCache(dir);
    expect(reloaded.size).toBe(1);
    reloaded.set("i3", "bm25", "h", value);
    const third = new DecisionCache(dir);
    expect(third.get("i1", "bm25", "h")).toEqual(value);
    expect(third.get("i3", "bm25", "h")).toEqual(value);
    expect(readFileSync(first.file, "utf8").split("\n").filter(Boolean)).toHaveLength(3);
  });

  it("loads an empty directory and a blank file", () => {
    const dir = tmp();
    expect(new DecisionCache(dir).size).toBe(0);
    writeFileSync(path.join(dir, "decision-cache.jsonl"), "\n\n");
    expect(new DecisionCache(dir).size).toBe(0);
  });
});

describe("shared decision calls in the selectors", () => {
  const corpus = buildCorpus({
    id: "c",
    items: ["alpha note about cats", "beta note about dogs", "gamma note about birds"].map(
      (line, i) => ({ id: `m${i}`, line, sources: [`D1:${i}`] }) as never,
    ),
  });
  let engineCalls = 0;
  const provider: FastDecisionProvider = {
    async decide(request): Promise<FastDecisionResult> {
      engineCalls += 1;
      return {
        answers: Object.fromEntries(
          Object.keys(request.questions).map((id) => [
            id,
            {
              value: "needed",
              probability: 0.6,
              abstain: false,
              predictionSet: ["needed"],
              route: "auto",
            },
          ]),
        ),
      };
    },
  };
  const depsFor = (cache: DecisionCache, itemId: string): SelectorDeps =>
    ({
      decisions: new RecordingDecisions(provider),
      probe: new RecordingDecisions(provider),
      decisionDeadlineMs: 10_000,
      context,
      shared: { cache, itemId },
    }) as unknown as SelectorDeps;

  it("makes one call for a -prob and -fuse pair, in either order, and across a reload", async () => {
    const dir = tmp();
    engineCalls = 0;
    const fuse = await runSelector(
      "bm25-laya-fuse",
      corpus,
      "cats",
      depsFor(new DecisionCache(dir), "q1"),
    );
    expect(engineCalls).toBe(1);
    expect(fuse.info).not.toHaveProperty("decisionShared");
    // a new process: the cache is loaded from the file
    const prob = await runSelector(
      "bm25-laya-prob",
      corpus,
      "cats",
      depsFor(new DecisionCache(dir), "q1"),
    );
    expect(engineCalls).toBe(1);
    expect(prob.info).toMatchObject({ decisionShared: true, fallback: false });
    expect(prob.info!.decisionCalls).toEqual(fuse.info!.decisionCalls);
    // the other item is a separate call
    await runSelector("bm25-laya-prob", corpus, "cats", depsFor(new DecisionCache(dir), "q2"));
    expect(engineCalls).toBe(2);
  });

  it("does not share when the query differs, nor with the product conditions", async () => {
    const dir = tmp();
    engineCalls = 0;
    await runSelector("bm25-laya-prob", corpus, "cats", depsFor(new DecisionCache(dir), "q1"));
    await runSelector("bm25-laya-fuse", corpus, "dogs", depsFor(new DecisionCache(dir), "q1"));
    expect(engineCalls).toBe(2);
    await runSelector("bm25-laya", corpus, "cats", depsFor(new DecisionCache(dir), "q1"));
    expect(engineCalls).toBe(3);
    expect(new DecisionCache(dir).size).toBe(2);
  });
});

describe("analysis of shared calls", () => {
  const call = {
    ms: 2_000,
    questions: 1,
    ok: true,
    answers: { e0: { value: "needed", probability: 0.8, abstain: false, route: "auto" } },
  };
  const row = (condition: string, shared: boolean, latencyMs: number): RetrievalRow => ({
    condition,
    itemId: "q1",
    dataset: "d",
    group: "g",
    category: "c",
    abstention: false,
    gold: ["D1:1"],
    goldInCorpus: ["D1:1"],
    rankedSources: [],
    selected: [],
    selectedSources: [],
    corpusEntries: 1,
    memoryTokens: 0,
    latencyMs,
    info: {
      poolSources: [["D1:1"]],
      decisionCalls: [call],
      deadlineMs: 10_000,
      ...(shared && { decisionShared: true }),
    },
  });

  it("counts a shared call once, but still joins its answers for each condition", () => {
    const made = collectSignal("a-prob", [row("a-prob", false, 2_010)]);
    const reused = collectSignal("a-fuse", [row("a-fuse", true, 3)]);
    expect(made.calls).toHaveLength(1);
    expect(reused.calls).toHaveLength(0);
    expect(reused.sharedRows).toBe(1);
    expect(reused.points).toHaveLength(1);
    expect(made.calls.length + reused.calls.length).toBe(1);
  });

  it("adds the call's time back to the latency of the row that reused it", () => {
    expect(standaloneLatencyMs(row("a", false, 2_010))).toBe(2_010);
    expect(standaloneLatencyMs(row("a", true, 3))).toBe(2_003);
  });

  it("reports calls once in the timeout table", () => {
    const text = layaSignalSection(
      [row("a-prob", false, 2_010), row("a-fuse", true, 3)],
      ["a-prob", "a-fuse"],
    ).join("\n");
    expect(text).toContain("Shared calls are counted once");
    expect(text).toMatch(/\| a-prob \| 1 \| 0 \|/);
    expect(text).toMatch(/\| a-fuse \| 0 \| 1 \|/);
  });
});
