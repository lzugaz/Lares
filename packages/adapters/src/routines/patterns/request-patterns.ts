export const PATTERN_WINDOW_DAYS = 30;
const PATTERN_MIN_REQUESTS = 3;
const MIN_DISTINCT_DAYS = 3;
const SAME_REQUEST_SIMILARITY = 0.5;
const SIGNATURE_TOKENS = 3;

type PatternRequest = { text: string; at: Date };

export type RequestPattern = {
  /** Most shared words, sorted: a proposal for a pattern that overlaps one is not repeated. */
  signature: string[];
  examples: string[];
  count: number;
  /** Set when most requests fall on one weekday or at one hour, in the member's time zone. */
  weekday?: string;
  hour?: number;
};

function tokens(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return new Set(words.map((word) => (word.length > 4 ? word.replace(/s$/, "") : word)));
}

function similarity(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared || 1);
}

function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "long",
    hour: "numeric",
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: get("weekday"),
    hour: Number(get("hour")),
  };
}

function validZone(timeZone: string | null | undefined): string {
  try {
    if (timeZone) new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** The mode of `values` when at least three of them agree. */
function dominant<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  const [best] = [...counts].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= PATTERN_MIN_REQUESTS ? best[0] : undefined;
}

/**
 * Groups similar requests and keeps those a person made at least three times on three different
 * days. Cheap and local: it only decides whether the model is worth asking.
 */
export function findRequestPatterns(
  requests: readonly PatternRequest[],
  options: { timeZone?: string | null } = {},
): RequestPattern[] {
  const timeZone = validZone(options.timeZone);
  const groups: Array<{ seed: Set<string>; items: PatternRequest[] }> = [];
  for (const request of [...requests].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const words = tokens(request.text);
    if (words.size === 0) continue;
    const group = groups.find(
      (candidate) => similarity(candidate.seed, words) >= SAME_REQUEST_SIMILARITY,
    );
    if (group) group.items.push(request);
    else groups.push({ seed: words, items: [request] });
  }
  const patterns: RequestPattern[] = [];
  for (const { items } of groups) {
    const local = items.map((item) => localParts(item.at, timeZone));
    if (items.length < PATTERN_MIN_REQUESTS) continue;
    if (new Set(local.map((part) => part.day)).size < MIN_DISTINCT_DAYS) continue;
    const frequency = new Map<string, number>();
    for (const item of items)
      for (const word of tokens(item.text)) frequency.set(word, (frequency.get(word) ?? 0) + 1);
    const signature = [...frequency]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, SIGNATURE_TOKENS)
      .map(([word]) => word)
      .sort();
    patterns.push({
      signature,
      examples: items.slice(-3).map((item) => item.text.trim().replace(/\s+/g, " ").slice(0, 200)),
      count: items.length,
      weekday: dominant(local.map((part) => part.weekday)),
      hour: dominant(local.map((part) => part.hour)),
    });
  }
  return patterns.sort(
    (a, b) => b.count - a.count || a.signature.join().localeCompare(b.signature.join()),
  );
}

/** Whether two patterns are the same request: they share most signature words. */
export function samePattern(a: readonly string[], b: readonly string[]): boolean {
  const shared = a.filter((word) => b.includes(word)).length;
  return shared >= Math.min(2, a.length, b.length);
}
