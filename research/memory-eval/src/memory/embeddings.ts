import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Ollama } from "../clients/ollama.js";
import { embeddingInstructions } from "../prompts/selection.prompt.js";

const BATCH = 32;

/**
 * Embeddings through Ollama, cached on disk by model and text. Memory entries are embedded when
 * they are written in a real deployment, so document embeddings are an index cost reported
 * apart; only the query embedding counts toward a selector's per-turn latency.
 */
export class EmbeddingIndex {
  private readonly cache = new Map<string, Float32Array>();
  private readonly file: string;
  /** Milliseconds spent embedding documents that were not cached. */
  indexMs = 0;

  constructor(
    private readonly ollama: Ollama,
    readonly model: string,
    cacheDir: string,
  ) {
    mkdirSync(cacheDir, { recursive: true });
    this.file = path.join(cacheDir, `${model.replace(/[^\w.-]+/g, "_")}.jsonl`);
    if (existsSync(this.file))
      for (const line of readFileSync(this.file, "utf8").split("\n")) {
        if (!line) continue;
        const { k, v } = JSON.parse(line) as { k: string; v: string };
        this.cache.set(k, new Float32Array(new Uint8Array(Buffer.from(v, "base64")).buffer));
      }
  }

  private key(text: string): string {
    return createHash("sha256").update(text).digest("hex").slice(0, 32);
  }

  private async embedAll(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const missing = [...new Set(texts.filter((text) => !this.cache.has(this.key(text))))];
    for (let start = 0; start < missing.length; start += BATCH) {
      const batch = missing.slice(start, start + BATCH);
      const vectors = await this.ollama.embed(this.model, batch, signal);
      const lines: string[] = [];
      batch.forEach((text, index) => {
        const vector = normalize(Float32Array.from(vectors[index]!));
        const k = this.key(text);
        this.cache.set(k, vector);
        lines.push(JSON.stringify({ k, v: Buffer.from(vector.buffer).toString("base64") }));
      });
      appendFileSync(this.file, `${lines.join("\n")}\n`);
    }
    return texts.map((text) => this.cache.get(this.key(text))!);
  }

  /** Document vectors, embedding (and timing) only what the cache lacks. */
  async documents(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const started = performance.now();
    const { document } = embeddingInstructions(this.model);
    const vectors = await this.embedAll(
      texts.map((text) => document + text),
      signal,
    );
    this.indexMs += performance.now() - started;
    return vectors;
  }

  /** The query vector; never cached, so its cost is measured on every turn. */
  async query(text: string, signal?: AbortSignal): Promise<Float32Array> {
    const { query } = embeddingInstructions(this.model);
    const [vector] = await this.ollama.embed(this.model, [query + text], signal);
    return normalize(Float32Array.from(vector!));
  }
}

function normalize(vector: Float32Array): Float32Array {
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return vector.map((value) => value / norm);
}

export function dot(a: Float32Array, b: Float32Array): number {
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += a[i]! * b[i]!;
  return total;
}
