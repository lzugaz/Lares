import { describe, expect, it } from "vitest";
import type { RetrievalRow } from "../run/store.js";
import type { SignalPoint } from "./laya-signal.js";
import {
  bootstrapAuc,
  calibrationBins,
  collectSignal,
  layaSignalSection,
  rocAuc,
} from "./laya-signal.js";

describe("rocAuc", () => {
  it("is 1 for a perfect ranking, 0 for a reversed one", () => {
    expect(rocAuc([0.9, 0.8, 0.2, 0.1], [true, true, false, false])).toBe(1);
    expect(rocAuc([0.1, 0.2, 0.8, 0.9], [true, true, false, false])).toBe(0);
  });

  it("counts ties as half", () => {
    expect(rocAuc([0.5, 0.5, 0.5, 0.5], [true, false, true, false])).toBe(0.5);
    // positives {0.9, 0.5}, negatives {0.5, 0.1}: 3 wins, 1 tie of 4 pairs = 3.5 / 4
    expect(rocAuc([0.9, 0.5, 0.5, 0.1], [true, true, false, false])).toBe(0.875);
  });

  it("matches the pair count on a small mixed case", () => {
    // positives 0.8, 0.4; negatives 0.6, 0.2: pairs won = (0.8>0.6, 0.8>0.2, 0.4>0.2) = 3 of 4
    expect(rocAuc([0.8, 0.6, 0.4, 0.2], [true, false, true, false])).toBe(0.75);
  });

  it("is undefined when a class is missing", () => {
    expect(rocAuc([0.1, 0.2], [true, true])).toBeNaN();
    expect(rocAuc([], [])).toBeNaN();
  });
});

const point = (p: number, relevant: boolean, group: string): SignalPoint => ({
  p,
  relevant,
  route: "review",
  abstain: false,
  value: "needed",
  group,
});

describe("bootstrapAuc", () => {
  it("resamples conversations and brackets a perfect signal at 1", () => {
    const points = ["a", "b", "c", "d"].flatMap((g) => [point(0.9, true, g), point(0.1, false, g)]);
    const interval = bootstrapAuc(points, { iterations: 200 });
    expect(interval).toEqual({ estimate: 1, low: 1, high: 1 });
  });

  it("has an interval around 0.5 for noise", () => {
    const points = ["a", "b", "c", "d", "e", "f"].flatMap((g, i) => [
      point(i % 2 ? 0.7 : 0.3, true, g),
      point(i % 2 ? 0.3 : 0.7, false, g),
    ]);
    const interval = bootstrapAuc(points, { iterations: 300 });
    expect(interval.estimate).toBe(0.5);
    expect(interval.low).toBeLessThan(0.5);
    expect(interval.high).toBeGreaterThan(0.5);
  });
});

describe("calibrationBins", () => {
  it("makes equal-count bins, lowest probability first", () => {
    const points = [0.1, 0.2, 0.3, 0.4, 0.6, 0.7, 0.8, 0.9].map((p) => ({
      p,
      relevant: p > 0.5,
    }));
    const bins = calibrationBins(points, 4);
    expect(bins.map((b) => b.n)).toEqual([2, 2, 2, 2]);
    expect(bins.map((b) => b.observed)).toEqual([0, 0, 1, 1]);
    expect(bins[0]).toMatchObject({ low: 0.1, high: 0.2 });
    expect(bins[3]!.meanP).toBeCloseTo(0.85);
  });

  it("returns fewer bins than asked when there are few points", () => {
    expect(calibrationBins([{ p: 0.5, relevant: true }], 10)).toHaveLength(1);
    expect(calibrationBins([], 10)).toEqual([]);
  });
});

function row(overrides: Partial<RetrievalRow>): RetrievalRow {
  return {
    condition: "hybrid-laya",
    itemId: "q1",
    dataset: "locomo",
    group: "c1",
    category: "single-hop",
    abstention: false,
    gold: ["D1:1"],
    goldInCorpus: ["D1:1"],
    rankedSources: [],
    selected: [],
    selectedSources: [],
    corpusEntries: 3,
    memoryTokens: 0,
    latencyMs: 0,
    ...overrides,
  };
}

const call = (answers: Record<string, [string, number, boolean, string]>, ms = 900) => ({
  ms,
  questions: Object.keys(answers).length,
  ok: true,
  answers: Object.fromEntries(
    Object.entries(answers).map(([id, [value, probability, abstain, route]]) => [
      id,
      { value, probability, abstain, route },
    ]),
  ),
});

describe("collectSignal", () => {
  it("joins answers to pool entries by index and turns not_needed into 1 - p", () => {
    const signal = collectSignal("hybrid-laya", [
      row({
        info: {
          poolSources: [["D1:9"], ["D1:1", "D1:2"]],
          decisionCalls: [
            call({ e0: ["not_needed", 0.8, true, "review"], e1: ["needed", 0.6, false, "auto"] }),
          ],
        },
      }),
    ]);
    expect(signal.joined).toBe(1);
    expect(signal.points).toEqual([
      expect.objectContaining({ p: expect.closeTo(0.2), relevant: false, abstain: true }),
      expect.objectContaining({ p: 0.6, relevant: true, route: "auto" }),
    ]);
  });

  it("skips rows recorded without a pool, and questions without reachable gold", () => {
    const signal = collectSignal("hybrid-laya", [
      row({ info: { decisionCalls: [call({ e0: ["needed", 0.9, false, "auto"] })] } }),
      row({
        goldInCorpus: [],
        info: {
          poolSources: [["D1:1"]],
          decisionCalls: [call({ e0: ["needed", 0.9, false, "auto"] })],
        },
      }),
    ]);
    expect(signal).toMatchObject({ joined: 0, skipped: 1, noGold: 1, points: [] });
  });

  it("renders a section, and says nothing when no condition has Laya calls", () => {
    expect(layaSignalSection([row({})], ["hybrid-laya"])).toEqual([]);
    const text = layaSignalSection(
      [
        row({
          info: {
            poolSources: [["D1:1"], ["D1:7"]],
            decisionCalls: [
              call(
                { e0: ["needed", 0.7, true, "review"], e1: ["not_needed", 0.7, true, "review"] },
                1800,
              ),
            ],
          },
        }),
      ],
      ["hybrid-laya"],
    ).join("\n");
    expect(text).toContain("## Laya signal");
    expect(text).toContain("needed/review/abstain");
    expect(text).toContain("1 (100.0%)");
  });
});
