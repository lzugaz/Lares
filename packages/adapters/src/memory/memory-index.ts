import { byteLength } from "@lares/core";
import type { MemoryPromptDocument } from "./memory-context.prompt.js";

/** One line of a memory document, as remember adds, replaces and removes it. */
export type MemoryEntry = {
  scope: MemoryPromptDocument["scope"];
  path: string;
  /** Line number in the document, so entries render in the order they were written. */
  line: number;
  /** The nearest markdown heading above the entry, which names what it is about. */
  heading: string;
  text: string;
  /** A temporary state with an end, which holds whatever the turn is about. */
  ends: boolean;
  savedOn?: string;
};

const HEADING = /^#{1,6}\s/;
const STAMP = /\(saved (\d{4}-\d{2}-\d{2})(, ends [^)]+)?\)$/;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
// Words that say nothing about what an entry is about; a query full of them must not rank them.
const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can could did do does for from had has have he her his how i if in into " +
    "is it its me my of on or our she so that the their them they this to was we were what when where which " +
    "who why will with would you your about any all also am just let like more not now please some tell than " +
    "then there these those up us want what's i'm"
  ).split(" "),
);

/** Splits documents into their entries: every non-empty line that is not a heading. */
export function memoryEntries(documents: readonly MemoryPromptDocument[]): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  for (const document of documents) {
    let heading = "";
    document.content
      .replace(/\r\n/g, "\n")
      .split("\n")
      .forEach((raw, line) => {
        const text = raw.trim();
        if (!text) {
          heading = "";
          return;
        }
        if (HEADING.test(text)) {
          heading = text;
          return;
        }
        const stamp = STAMP.exec(text);
        entries.push({
          scope: document.scope,
          path: document.path,
          line,
          heading,
          text,
          ends: Boolean(stamp?.[2]),
          ...(stamp?.[1] ? { savedOn: stamp[1] } : {}),
        });
      });
  }
  return entries;
}

/**
 * Words to match on: lower-cased letters and digits with common English endings taken off, and
 * adjacent pairs inside Chinese or Japanese runs, which have no spaces between words.
 */
function memoryTerms(text: string): string[] {
  const terms: string[] = [];
  const runs =
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+|[\p{L}\p{N}]+/gu) ?? [];
  for (const run of runs) {
    if (CJK_RUN.test(run)) {
      if (run.length === 1) terms.push(run);
      for (let i = 0; i < run.length - 1; i += 1) terms.push(run.slice(i, i + 2));
    } else if (!STOPWORDS.has(run)) terms.push(stem(run));
  }
  return terms;
}

function stem(word: string): string {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

const K1 = 1.2;
const B = 0.75;

/**
 * Entries that share words with the query, best first, scored with BM25. `context` is earlier
 * conversation, which counts for less than the message itself.
 */
export function rankMemoryEntries(
  entries: readonly MemoryEntry[],
  query: { text: string; context?: string },
): Array<{ entry: MemoryEntry; score: number }> {
  return rankByWords(
    entries,
    (entry) => `${entry.heading.replace(HEADING, "")} ${entry.text}`,
    query,
    newerFirst,
  ).map(({ item, score }) => ({ entry: item, score }));
}

/** Items that share words with the query, best first, scored with BM25; ties go to `tieBreak`. */
export function rankByWords<T>(
  items: readonly T[],
  textOf: (item: T) => string,
  query: { text: string; context?: string },
  tieBreak: (left: T, right: T) => number = () => 0,
): Array<{ item: T; score: number }> {
  const weights = new Map<string, number>();
  for (const term of memoryTerms(query.context ?? "")) weights.set(term, 0.3);
  for (const term of memoryTerms(query.text)) weights.set(term, 1);
  if (!weights.size || !items.length) return [];
  const documents = items.map((item) => {
    const counts = new Map<string, number>();
    const terms = memoryTerms(textOf(item));
    for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
    return { item, counts, length: terms.length };
  });
  const average = documents.reduce((sum, document) => sum + document.length, 0) / documents.length;
  const frequency = new Map<string, number>();
  for (const { counts } of documents)
    for (const term of counts.keys())
      if (weights.has(term)) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  return documents
    .map(({ item, counts, length }) => {
      let score = 0;
      for (const [term, weight] of weights) {
        const count = counts.get(term);
        if (!count) continue;
        const found = frequency.get(term) ?? 0;
        const idf = Math.log(1 + (documents.length - found + 0.5) / (found + 0.5));
        score +=
          weight * idf * ((count * (K1 + 1)) / (count + K1 * (1 - B + (B * length) / average)));
      }
      return { item, score };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || tieBreak(left.item, right.item));
}

/** Newest saved first; an entry written later in its document is newer than one above it. */
export function newerFirst(left: MemoryEntry, right: MemoryEntry): number {
  const leftDate = left.savedOn ?? "";
  const rightDate = right.savedOn ?? "";
  if (leftDate !== rightDate) return leftDate < rightDate ? 1 : -1;
  return right.line - left.line;
}

export function entryKey(entry: Pick<MemoryEntry, "scope" | "path" | "line">): string {
  return `${entry.scope}\0${entry.path}\0${entry.line}`;
}

/**
 * The documents cut down to the chosen entries, each with the heading it sits under, in the
 * order they were written. `storedBytes` and the entry counts keep describing the whole document.
 */
export function documentsWithEntries(
  documents: readonly MemoryPromptDocument[],
  chosen: ReadonlySet<string>,
): MemoryPromptDocument[] {
  const all = memoryEntries(documents);
  return documents.flatMap((document) => {
    const lines = document.content.replace(/\r\n/g, "\n").split("\n");
    const own = all.filter(
      (entry) => entry.scope === document.scope && entry.path === document.path,
    );
    const kept = own.filter((entry) => chosen.has(entryKey(entry)));
    if (!kept.length) return [];
    const shown: string[] = [];
    let heading = "";
    for (const entry of kept) {
      if (entry.heading && entry.heading !== heading) shown.push(entry.heading);
      heading = entry.heading;
      shown.push(lines[entry.line]!.trim());
    }
    return [
      {
        ...document,
        content: shown.join("\n"),
        storedBytes: byteLength(document.content),
        shownEntries: kept.length,
        totalEntries: own.length,
      },
    ];
  });
}
