import { describe, expect, it } from "vitest";
import { allAtK, precisionAtK, recallAtK, reciprocalRank } from "./retrieval.js";
import {
  bootstrapMean,
  bootstrapRatio,
  cohenKappa,
  discordant,
  holm,
  mcnemarExact,
  mcnemarSampleSize,
  normalQuantile,
  pairedBootstrap,
  quantile,
  seededShuffle,
} from "./stats.js";

describe("retrieval metrics", () => {
  const ranked = [["t1"], ["t9"], ["t2", "s1"], ["t2"], ["t7"]];

  it("counts each gold id once across chunks", () => {
    expect(recallAtK(ranked, ["t2", "t7"], 1)).toBe(0);
    expect(recallAtK(ranked, ["t2", "t7"], 3)).toBe(0.5);
    expect(recallAtK(ranked, ["t2", "t7"], 5)).toBe(1);
    expect(recallAtK(ranked, ["s1"], 3)).toBe(1);
    expect(allAtK(ranked, ["t2", "t7"], 4)).toBe(0);
    expect(allAtK(ranked, ["t2", "t7"], 5)).toBe(1);
  });

  it("measures precision over what was selected, and is undefined without a selection", () => {
    expect(precisionAtK(ranked, ["t2"], 4)).toBe(0.5);
    expect(precisionAtK(ranked.slice(0, 2), ["t1"], 10)).toBe(0.5);
    expect(precisionAtK([], ["t1"], 5)).toBeNaN();
    expect(recallAtK(ranked, [], 5)).toBeNaN();
  });

  it("scores the first relevant rank", () => {
    expect(reciprocalRank(ranked, ["t2"])).toBeCloseTo(1 / 3);
    expect(reciprocalRank(ranked, ["zz"])).toBe(0);
  });
});

describe("bootstrap", () => {
  it("is reproducible for a seed and brackets the mean", () => {
    const values = Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? 1 : 0));
    const first = bootstrapMean(values, { seed: 7, iterations: 2000 });
    expect(bootstrapMean(values, { seed: 7, iterations: 2000 })).toEqual(first);
    expect(first.estimate).toBeCloseTo(0.2);
    expect(first.low).toBeLessThan(0.2);
    expect(first.high).toBeGreaterThan(0.2);
    // Binomial standard error is 0.028, so the 95% interval is about +-0.055.
    expect(first.high - first.low).toBeGreaterThan(0.08);
    expect(first.high - first.low).toBeLessThan(0.14);
  });

  it("widens when observations are clustered", () => {
    const values = Array.from({ length: 100 }, (_, i) => (i < 50 ? 1 : 0));
    const clusters = values.map((_, i) => `c${Math.floor(i / 10)}`);
    const flat = bootstrapMean(values, { iterations: 2000 });
    const grouped = bootstrapMean(values, { iterations: 2000, clusters });
    expect(grouped.high - grouped.low).toBeGreaterThan(flat.high - flat.low);
  });

  it("finds a consistent paired difference and not a null one", () => {
    const a = Array.from({ length: 100 }, (_, i) => i / 100 + 0.1);
    const b = Array.from({ length: 100 }, (_, i) => i / 100);
    const shifted = pairedBootstrap(a, b, { iterations: 2000 });
    expect(shifted.estimate).toBeCloseTo(0.1);
    expect(shifted.low).toBeCloseTo(0.1);
    expect(shifted.p).toBeLessThan(0.001);
    const noise = Array.from({ length: 100 }, (_, i) => (i % 2 ? 1 : -1));
    const nul = pairedBootstrap(noise, new Array(100).fill(0), { iterations: 2000 });
    expect(nul.p).toBeGreaterThan(0.5);
    expect(pairedBootstrap([1, 1], [1, 1]).p).toBe(1);
  });

  it("bootstraps a ratio of means", () => {
    const ratio = bootstrapRatio([1, 2, 3, 4], [2, 4, 6, 8], { iterations: 500 });
    expect(ratio.estimate).toBe(0.5);
    expect(ratio.low).toBeCloseTo(0.5);
    expect(ratio.high).toBeCloseTo(0.5);
  });
});

describe("McNemar", () => {
  it("matches the exact binomial test", () => {
    // b=1, c=9: 2 * P(X <= 1 | n=10, p=.5) = 2 * 11/1024.
    expect(mcnemarExact(1, 9).p).toBeCloseTo(22 / 1024, 10);
    expect(mcnemarExact(5, 5).p).toBe(1);
    expect(mcnemarExact(0, 0).p).toBe(1);
    expect(mcnemarExact(0, 25).p).toBeLessThan(1e-6);
  });

  it("counts discordant pairs", () => {
    expect(discordant([true, true, false, false], [true, false, true, true])).toEqual({
      b: 1,
      c: 2,
    });
  });

  it("sizes a study", () => {
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalQuantile(0.8)).toBeCloseTo(0.841621, 5);
    // 15% discordant pairs, 5 point difference, alpha .05, power .8: about 470 pairs.
    expect(mcnemarSampleSize({ discordant: 0.15, delta: 0.05 })).toBeGreaterThan(450);
    expect(mcnemarSampleSize({ discordant: 0.15, delta: 0.05 })).toBeLessThan(490);
  });
});

describe("corrections and agreement", () => {
  it("applies Holm step-down and keeps input order", () => {
    const adjusted = holm([0.01, 0.04, 0.03, 0.005]);
    expect(adjusted[3]).toBeCloseTo(0.02);
    expect(adjusted[0]).toBeCloseTo(0.03);
    expect(adjusted[2]).toBeCloseTo(0.06);
    expect(adjusted[1]).toBeCloseTo(0.06);
  });

  it("computes Cohen's kappa", () => {
    expect(cohenKappa([true, false, true, false], [true, false, true, false])).toBe(1);
    const first = [...new Array(12).fill(true), ...new Array(8).fill(false)];
    const second = [
      ...new Array(10).fill(true),
      false,
      false,
      true,
      true,
      ...new Array(6).fill(false),
    ];
    // p_o = (10 + 6) / 20 = .8; p1 = .6, p2 = .6; p_e = .36 + .16 = .52; kappa = .28 / .48.
    expect(cohenKappa(first, second)).toBeCloseTo(0.28 / 0.48);
  });

  it("interpolates quantiles and shuffles deterministically", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(seededShuffle([1, 2, 3, 4, 5], 3)).toEqual(seededShuffle([1, 2, 3, 4, 5], 3));
    expect([...seededShuffle([1, 2, 3, 4, 5], 3)].sort()).toEqual([1, 2, 3, 4, 5]);
  });
});
