import path from "node:path";
import { bestEffort } from "@lares/logging";
import type { MeaningRanker } from "../memory/memory-embeddings.js";
import { rankHybrid } from "../memory/memory-embeddings.js";
import { readTextFile, scanFolder } from "./knowledge-files.js";

const CHUNK_CHARS = 1_200;
/** How long a scan stays fresh; a search after that looks at the folder again. */
const FRESH_MS = 15_000;
/** Files embedded and ranked can be many, so the search may wait longer than a memory turn does. */
const MEANING_DEADLINE_MS = 8_000;
/** Index entries kept per process, so a few chosen folders never grow without bound. */
const MAX_FOLDERS = 16;

type KnowledgeChunk = {
  /** Absolute path of the file, as the person knows it. */
  file: string;
  /** First line of the passage in the file, from 1. */
  line: number;
  text: string;
};

type KnowledgeStatus = {
  files: number;
  passages: number;
  /** Files left out: hidden, credential, too large, links or not plain text. */
  skipped: number;
  /** The folder has more files than are indexed. */
  truncated: boolean;
  /** Set when the folder could not be read, such as when this server cannot see it. */
  unreadable: boolean;
};

type Indexed = { mtimeMs: number; size: number; chunks: KnowledgeChunk[] };
type FolderIndex = { files: Map<string, Indexed>; scannedAt: number; status: KnowledgeStatus };

const folders = new Map<string, FolderIndex>();

/** Passages of about a paragraph or two, each with the line it starts on. */
export function chunkText(file: string, text: string): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];
  let current: string[] = [];
  let length = 0;
  let start = 1;
  const flush = (next: number) => {
    const body = current.join("\n").trim();
    if (body) chunks.push({ file, line: start, text: body });
    current = [];
    length = 0;
    start = next;
  };
  text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .forEach((line, index) => {
      const heading = /^#{1,6}\s/.test(line);
      if (current.length && (length + line.length > CHUNK_CHARS || (heading && length > 200)))
        flush(index + 1);
      if (!current.length && !line.trim()) {
        start = index + 2;
        return;
      }
      // A single line longer than a passage is cut where it falls.
      for (let at = 0; at < Math.max(line.length, 1); at += CHUNK_CHARS) {
        const piece = line.slice(at, at + CHUNK_CHARS);
        if (at > 0) flush(index + 1);
        current.push(piece);
        length += piece.length + 1;
      }
    });
  flush(0);
  return chunks;
}

async function refresh(root: string, force: boolean): Promise<FolderIndex> {
  const known = folders.get(root);
  if (known && !force && Date.now() - known.scannedAt < FRESH_MS) return known;
  const scan = await bestEffort("scan a document folder", scanFolder(root));
  if (!scan) {
    const gone: FolderIndex = {
      files: new Map(),
      scannedAt: Date.now(),
      status: { files: 0, passages: 0, skipped: 0, truncated: false, unreadable: true },
    };
    folders.set(root, gone);
    return gone;
  }
  const files = new Map<string, Indexed>();
  let skipped = scan.skipped;
  for (const file of scan.files) {
    const before = known?.files.get(file.relative);
    if (before && before.mtimeMs === file.mtimeMs && before.size === file.size) {
      files.set(file.relative, before);
      continue;
    }
    const text = await bestEffort("read an indexed file", readTextFile(root, file.relative));
    if (text === undefined) {
      skipped += 1;
      continue;
    }
    files.set(file.relative, {
      mtimeMs: file.mtimeMs,
      size: file.size,
      chunks: chunkText(path.join(root, file.relative), text),
    });
  }
  const passages = [...files.values()].reduce((sum, file) => sum + file.chunks.length, 0);
  const index: FolderIndex = {
    files,
    scannedAt: Date.now(),
    status: { files: files.size, passages, skipped, truncated: scan.truncated, unreadable: false },
  };
  folders.delete(root);
  folders.set(root, index);
  if (folders.size > MAX_FOLDERS) folders.delete(folders.keys().next().value!);
  return index;
}

/** What indexing the folder found, looking at it again now. */
export async function knowledgeStatus(root: string): Promise<KnowledgeStatus> {
  return (await refresh(root, true)).status;
}

/** The passages that best answer a query across the folders, by shared words and by meaning. */
export async function searchKnowledge(input: {
  roots: readonly string[];
  query: string;
  meaning?: MeaningRanker;
  signal?: AbortSignal;
  limit?: number;
}): Promise<KnowledgeChunk[]> {
  const indexes = await Promise.all(input.roots.map((root) => refresh(root, false)));
  const chunks = indexes.flatMap((index) =>
    [...index.files.values()].flatMap((file) => file.chunks),
  );
  const ranked = await rankHybrid({
    items: chunks,
    textOf: (chunk) => `${path.basename(chunk.file)} ${chunk.text}`,
    keyOf: (chunk) => `${chunk.file}\0${chunk.line}`,
    query: { text: input.query },
    meaning: input.meaning,
    options: { signal: input.signal, deadlineMs: MEANING_DEADLINE_MS },
  });
  return ranked.slice(0, input.limit ?? 6).map(({ item }) => item);
}
