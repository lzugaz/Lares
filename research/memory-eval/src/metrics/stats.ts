/** Seeded PRNG (mulberry32): every resample and subsample in the study is reproducible. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates with a seeded generator; returns a new array. */
export function seededShuffle<T>(values: readonly T[], seed: number): T[] {
  const random = seededRandom(seed);
  const out = [...values];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export function mean(values: readonly number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : Number.NaN;
}

/** Linear-interpolated quantile, q in [0, 1]. */
export function quantile(values: readonly number[], q: number): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low);
}

export type Interval = { estimate: number; low: number; high: number };
export type BootstrapOptions = {
  iterations?: number;
  seed?: number;
  /** Confidence level, default 0.95. */
  level?: number;
  /**
   * Cluster id per observation. Observations from one conversation are not independent, so the
   * bootstrap resamples whole clusters when given.
   */
  clusters?: readonly string[];
};

/** Index lists to resample: one per cluster, or one per observation without clusters. */
function resamplingUnits(n: number, clusters?: readonly string[]): number[][] {
  if (!clusters) return Array.from({ length: n }, (_, index) => [index]);
  if (clusters.length !== n) throw new Error("clusters must have one id per observation");
  const units = new Map<string, number[]>();
  clusters.forEach((cluster, index) => {
    const unit = units.get(cluster) ?? [];
    unit.push(index);
    units.set(cluster, unit);
  });
  return [...units.values()];
}

/** Percentile bootstrap of a statistic over (optionally clustered) resamples. */
export function bootstrap(
  n: number,
  statistic: (indices: number[]) => number,
  options: BootstrapOptions,
): number[] {
  const { iterations = 10_000, seed = 1 } = options;
  const units = resamplingUnits(n, options.clusters);
  const random = seededRandom(seed);
  const stats: number[] = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const indices: number[] = [];
    for (let draw = 0; draw < units.length; draw += 1)
      indices.push(...units[Math.floor(random() * units.length)]!);
    const value = statistic(indices);
    if (Number.isFinite(value)) stats.push(value);
  }
  return stats;
}

/** Mean with a percentile bootstrap confidence interval. */
export function bootstrapMean(values: readonly number[], options: BootstrapOptions = {}): Interval {
  const level = options.level ?? 0.95;
  const stats = bootstrap(
    values.length,
    (indices) => mean(indices.map((i) => values[i]!)),
    options,
  );
  return {
    estimate: mean(values),
    low: quantile(stats, (1 - level) / 2),
    high: quantile(stats, 1 - (1 - level) / 2),
  };
}

export type PairedComparison = Interval & {
  /** Two-sided bootstrap p-value for "mean difference is 0" (Koehn 2004 style). */
  p: number;
  n: number;
};

/**
 * Paired bootstrap of mean(a - b). The p-value is twice the share of resampled differences on
 * the far side of zero, floored at 1 / iterations so it is never reported as exactly 0.
 */
export function pairedBootstrap(
  a: readonly number[],
  b: readonly number[],
  options: BootstrapOptions = {},
): PairedComparison {
  if (a.length !== b.length) throw new Error("paired samples must have equal length");
  const level = options.level ?? 0.95;
  const iterations = options.iterations ?? 10_000;
  const diffs = a.map((value, index) => value - b[index]!);
  const stats = bootstrap(diffs.length, (indices) => mean(indices.map((i) => diffs[i]!)), {
    ...options,
    iterations,
  });
  const estimate = mean(diffs);
  const below = stats.filter((value) => value <= 0).length / stats.length;
  const above = stats.filter((value) => value >= 0).length / stats.length;
  return {
    estimate,
    low: quantile(stats, (1 - level) / 2),
    high: quantile(stats, 1 - (1 - level) / 2),
    p: diffs.every((d) => d === 0)
      ? 1
      : Math.min(1, Math.max(1 / iterations, 2 * Math.min(below, above))),
    n: diffs.length,
  };
}

/** Ratio of means mean(a) / mean(b) with a paired percentile bootstrap interval. */
export function bootstrapRatio(
  a: readonly number[],
  b: readonly number[],
  options: BootstrapOptions = {},
): Interval {
  const level = options.level ?? 0.95;
  const ratio = (indices: number[]) =>
    mean(indices.map((i) => a[i]!)) / mean(indices.map((i) => b[i]!));
  const stats = bootstrap(a.length, ratio, options);
  return {
    estimate: mean(a) / mean(b),
    low: quantile(stats, (1 - level) / 2),
    high: quantile(stats, 1 - (1 - level) / 2),
  };
}

function logChoose(n: number, k: number): number {
  let total = 0;
  for (let i = 1; i <= k; i += 1) total += Math.log(n - k + i) - Math.log(i);
  return total;
}

/**
 * Exact McNemar test for paired binary outcomes. `b` = pairs where only the first condition is
 * correct, `c` = pairs where only the second is. Two-sided binomial p under p = 0.5.
 */
export function mcnemarExact(b: number, c: number): { b: number; c: number; p: number } {
  const n = b + c;
  if (n === 0) return { b, c, p: 1 };
  const k = Math.min(b, c);
  let tail = 0;
  for (let i = 0; i <= k; i += 1) tail += Math.exp(logChoose(n, i) - n * Math.LN2);
  return { b, c, p: Math.min(1, 2 * tail) };
}

/** Discordant counts for paired booleans: b = first right only, c = second right only. */
export function discordant(first: readonly boolean[], second: readonly boolean[]) {
  if (first.length !== second.length) throw new Error("paired samples must have equal length");
  let b = 0;
  let c = 0;
  first.forEach((value, index) => {
    if (value && !second[index]) b += 1;
    if (!value && second[index]) c += 1;
  });
  return { b, c };
}

/** Holm-Bonferroni step-down adjusted p-values, in the input order. */
export function holm(pValues: readonly number[]): number[] {
  const order = pValues.map((p, index) => ({ p, index })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(pValues.length);
  let running = 0;
  order.forEach(({ p, index }, rank) => {
    running = Math.max(running, Math.min(1, (pValues.length - rank) * p));
    adjusted[index] = running;
  });
  return adjusted;
}

/** Cohen's kappa for two raters' binary labels. */
export function cohenKappa(first: readonly boolean[], second: readonly boolean[]): number {
  const n = first.length;
  if (!n || n !== second.length) return Number.NaN;
  const agree = first.filter((value, index) => value === second[index]).length / n;
  const p1 = first.filter(Boolean).length / n;
  const p2 = second.filter(Boolean).length / n;
  const chance = p1 * p2 + (1 - p1) * (1 - p2);
  return chance === 1 ? 1 : (agree - chance) / (1 - chance);
}

/** Inverse standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9). */
export function normalQuantile(p: number): number {
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972,
    -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p > 1 - low) return -normalQuantile(1 - p);
  const q = p - 0.5;
  const r = q * q;
  return (
    ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
    (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
  );
}

/**
 * Pairs needed for McNemar to detect an accuracy difference `delta` when a share `discordant`
 * of pairs disagree (Connor 1987 normal approximation), two-sided.
 */
export function mcnemarSampleSize(input: {
  discordant: number;
  delta: number;
  alpha?: number;
  power?: number;
}): number {
  const { discordant: pd, delta, alpha = 0.05, power = 0.8 } = input;
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(power);
  return Math.ceil(
    (za * Math.sqrt(pd) + zb * Math.sqrt(pd - delta * delta)) ** 2 / (delta * delta),
  );
}
