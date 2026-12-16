import type { FastDecisionProvider, FastDecisionResult } from "@lares/adapter-kit";
import type { MemoryEntry } from "@lares/adapters/memory-index";
import { describe, expect, it } from "vitest";
import { positiveInt } from "../run/options.js";
import { decideProbabilities, pNeeded, rerankByProbability } from "./probabilities.js";

const context = {
  operationId: "t",
  traceId: "t",
  userId: "u",
  spaceId: "s",
  signal: new AbortController().signal,
};
const pool = ["a", "b", "c"].map((text, line) => ({
  entry: { scope: "member", path: "MEMORY.md", line, text } as unknown as MemoryEntry,
  score: 1,
}));

describe("pNeeded", () => {
  it("is the probability for needed and its complement for not_needed, abstained or not", () => {
    expect(pNeeded({ value: "needed", probability: 0.7 })).toBe(0.7);
    expect(pNeeded({ value: "not_needed", probability: 0.7 })).toBeCloseTo(0.3);
    expect(pNeeded(undefined)).toBeUndefined();
    expect(pNeeded({ value: "other", probability: 0.5 })).toBeUndefined();
  });
});

describe("rerankByProbability", () => {
  it("orders by probability and keeps the base order on ties", () => {
    expect(rerankByProbability(["a", "b", "c", "d"], [0.2, 0.9, 0.2, 0.9])).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  it("puts unanswered entries after answered ones, in base order", () => {
    expect(rerankByProbability(["a", "b", "c", "d"], [undefined, 0.1, undefined, 0.4])).toEqual([
      "d",
      "b",
      "a",
      "c",
    ]);
  });

  it("keeps the base order when nothing was answered", () => {
    expect(rerankByProbability(["a", "b", "c"], [])).toEqual(["a", "b", "c"]);
  });

  it("uses an abstained answer's probability as it is", () => {
    const abstained = pNeeded({ value: "needed", probability: 0.95 });
    expect(rerankByProbability(["a", "b"], [0.5, abstained])).toEqual(["b", "a"]);
  });
});

describe("deadline plumbing", () => {
  const answering = (delayMs: number): FastDecisionProvider & { signals: AbortSignal[] } => {
    const signals: AbortSignal[] = [];
    return {
      signals,
      decide: (request, ctx) =>
        new Promise<FastDecisionResult>((resolve, reject) => {
          signals.push(ctx.signal);
          const timer = setTimeout(
            () =>
              resolve({
                answers: Object.fromEntries(
                  Object.keys(request.questions).map((id) => [
                    id,
                    {
                      value: "needed",
                      probability: 0.6,
                      abstain: true,
                      predictionSet: ["needed"],
                      route: "review",
                    },
                  ]),
                ),
              }),
            delayMs,
          );
          ctx.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new Error("aborted"));
          });
        }),
    };
  };

  it("returns one answer per pool entry when the call beats the deadline", async () => {
    const answers = await decideProbabilities(answering(5), pool, { text: "q" }, context, 1_000);
    expect(answers).toHaveLength(3);
    expect(answers![0]).toMatchObject({ value: "needed", abstain: true, route: "review" });
  });

  it("gives up at the chosen deadline, not the product's", async () => {
    expect(await decideProbabilities(answering(300), pool, { text: "q" }, context, 20)).toBe(
      undefined,
    );
    // The same slow call succeeds when the study allows longer.
    expect(
      await decideProbabilities(answering(300), pool, { text: "q" }, context, 5_000),
    ).toHaveLength(3);
  });

  it("asks the product's question for every pool entry", async () => {
    let seen: Record<string, { instructions: string }> = {};
    await decideProbabilities(
      {
        decide: async (request) => {
          seen = request.questions as typeof seen;
          return { answers: {} };
        },
      },
      pool,
      { text: "q" },
      context,
      1_000,
    );
    expect(Object.keys(seen)).toEqual(["e0", "e1", "e2"]);
    expect(seen.e1!.instructions).toContain("Note: b");
  });

  it("validates the option value", () => {
    expect(positiveInt("10000", "--decision-deadline-ms")).toBe(10_000);
    expect(() => positiveInt("0", "--decision-deadline-ms")).toThrow(/positive integer/);
    expect(() => positiveInt("fast", "--decision-deadline-ms")).toThrow(/positive integer/);
  });
});
