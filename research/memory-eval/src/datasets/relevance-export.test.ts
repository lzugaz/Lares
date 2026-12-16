import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PRODUCT_DECISION_DEADLINE_MS } from "../clients/decisions.js";
import { exportRelevance, pairsFor, splitConversations } from "./relevance-export.js";
import type { EvalItem } from "./types.js";

const dir = mkdtempSync(path.join(tmpdir(), "relevance-"));
afterAll(() => rmSync(dir, { recursive: true }));

const conversations = Array.from({ length: 10 }, (_, i) => `conv-${i}`);

describe("splitConversations", () => {
  it("is disjoint, complete and deterministic whatever the input order", () => {
    const a = splitConversations(conversations);
    const b = splitConversations([...conversations].reverse());
    expect(a).toEqual(b);
    expect(a.test.length).toBe(3);
    expect(a.train.filter((g) => a.test.includes(g))).toEqual([]);
    expect([...a.train, ...a.test].sort()).toEqual([...conversations].sort());
  });

  it("depends on the seed and keeps both sides non-empty for tiny sets", () => {
    expect(splitConversations(conversations, 1)).not.toEqual(splitConversations(conversations, 2));
    const two = splitConversations(["a", "b"]);
    expect(two.train).toHaveLength(1);
    expect(two.test).toHaveLength(1);
  });
});

function item(group: string, n: number): EvalItem {
  const items = Array.from({ length: 4 }, (_, i) => ({
    id: `${group}:m${i}`,
    line: `${group} note ${i} about ${i === 1 ? "cats" : "other things"}`,
    heading: "## Session 1",
    sources: [`D1:${i}`],
  }));
  return {
    id: `${group}:q${n}`,
    dataset: "locomo",
    group,
    category: "single-hop",
    question: "Which cats?",
    abstention: false,
    corpus: { id: group, items },
    evidence: ["D1:1"],
  };
}

describe("relevance pairs", () => {
  it("labels entries carrying gold evidence needed and the pool's others not_needed", () => {
    const pairs = pairsFor(item("c", 0));
    expect(pairs.filter((p) => p.label === "needed").map((p) => p.entryId)).toEqual(["c:m1"]);
    expect(pairs.filter((p) => p.label === "not_needed")).toHaveLength(3);
    expect(pairs[0]).toMatchObject({ message: "Which cats?", earlier: null });
  });

  it("writes a header and never mixes conversations across splits", () => {
    const items = conversations.flatMap((g) => [item(g, 0), item(g, 1)]);
    const train = exportRelevance(items, { split: "train", out: path.join(dir, "train.jsonl") });
    const test = exportRelevance(items, { split: "test", out: path.join(dir, "test.jsonl") });
    const seen = (file: string) =>
      new Set(
        readFileSync(path.join(dir, file), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { type: string; conversation?: string })
          .filter((row) => row.type === "pair")
          .map((row) => row.conversation),
      );
    const trainSeen = seen("train.jsonl");
    const testSeen = seen("test.jsonl");
    expect([...trainSeen].filter((g) => testSeen.has(g))).toEqual([]);
    expect(train.conversations).toEqual(test.conversations);
    expect(train).toMatchObject({ split: "train", splitSeed: expect.any(Number) });
    expect([...testSeen].sort()).toEqual(test.conversations.test);
  });
});

describe("product deadline", () => {
  it("matches the constant in the product's memory-selection.ts", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../../../../packages/adapters/src/memory/memory-selection.ts"),
      "utf8",
    );
    expect(source).toContain(
      `MEMORY_DECISION_DEADLINE_MS = ${PRODUCT_DECISION_DEADLINE_MS.toLocaleString("en").replace(",", "_")};`,
    );
  });
});
