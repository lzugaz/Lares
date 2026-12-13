import type { MemoryPromptDocument } from "@lares/adapters/memory-context-prompt";
import type { MemoryEntry } from "@lares/adapters/memory-index";
import { entryKey, memoryEntries } from "@lares/adapters/memory-index";
import type { Corpus, MemoryItem } from "../datasets/types.js";

/** A corpus as the product sees it: memory documents, their parsed entries, and the way back. */
export type BuiltCorpus = {
  id: string;
  documents: MemoryPromptDocument[];
  entries: MemoryEntry[];
  itemOf: (entry: MemoryEntry) => MemoryItem;
  /** Every evidence id some entry carries. */
  sources: Set<string>;
};

/**
 * Writes the items into markdown memory documents (one per scope and path, a heading above each
 * run of entries) and parses them back with the product's own `memoryEntries`, so selection
 * runs on exactly what the product would index.
 */
export function buildCorpus(corpus: Corpus): BuiltCorpus {
  type Document = {
    scope: MemoryPromptDocument["scope"];
    path: string;
    lines: string[];
    items: Map<number, MemoryItem>;
    heading?: string;
  };
  const byDocument = new Map<string, Document>();
  for (const item of corpus.items) {
    const scope = item.scope ?? "member";
    const path = item.path ?? "MEMORY.md";
    const key = `${scope}\0${path}`;
    const document: Document = byDocument.get(key) ?? { scope, path, lines: [], items: new Map() };
    byDocument.set(key, document);
    if (document.heading !== item.heading) {
      document.heading = item.heading;
      if (document.lines.length) document.lines.push("");
      if (item.heading) document.lines.push(item.heading);
    }
    document.items.set(document.lines.length, item);
    document.lines.push(item.line);
  }
  const documents: MemoryPromptDocument[] = [...byDocument.values()].map((document) => ({
    scope: document.scope,
    path: document.path,
    revision: 1,
    content: document.lines.join("\n"),
  }));
  const lookup = new Map<string, MemoryItem>();
  for (const document of byDocument.values())
    for (const [line, item] of document.items)
      lookup.set(entryKey({ scope: document.scope, path: document.path, line }), item);
  const entries = memoryEntries(documents);
  if (entries.length !== corpus.items.length)
    throw new Error(
      `corpus ${corpus.id}: ${corpus.items.length} items parsed as ${entries.length} entries`,
    );
  return {
    id: corpus.id,
    documents,
    entries,
    sources: new Set(corpus.items.flatMap((item) => item.sources)),
    itemOf: (entry) => {
      const item = lookup.get(entryKey(entry));
      if (!item) throw new Error(`no item at ${entry.path}:${entry.line}`);
      return item;
    },
  };
}
