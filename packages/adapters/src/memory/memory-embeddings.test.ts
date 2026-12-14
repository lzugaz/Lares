import { describe, expect, it } from "vitest";
import type { MemoryEmbedder, VectorCache } from "./memory-embeddings.js";
import {
  createMeaningRanker,
  fuseRankings,
  memoryEmbedderFor,
  openAiCompatibleEmbedder,
  rankForTurn,
} from "./memory-embeddings.js";
import { memoryEntries } from "./memory-index.js";

const entries = memoryEntries([
  {
    scope: "bot",
    path: "memory.md",
    content: "Is vegetarian and avoids fish\nLikes jazz on Sundays\nDog is called Rex",
  } as never,
]);

/** Food words point one way and music words another, so meaning can match without shared words. */
function fakeEmbedder(id: string) {
  const calls: string[][] = [];
  const embedder: MemoryEmbedder = {
    id,
    model: "fake",
    async embed(texts) {
      calls.push(texts);
      return texts.map((text) =>
        /vegetarian|cook|dinner/.test(text) ? Float32Array.of(1, 0) : Float32Array.of(0, 1),
      );
    },
  };
  return { embedder, calls };
}

function memoryCache() {
  const stored = new Map<string, Float32Array>();
  const cache: VectorCache = {
    async read(_model, hashes) {
      return new Map(
        hashes.flatMap((hash) => (stored.has(hash) ? [[hash, stored.get(hash)!]] : [])),
      );
    },
    async write(_model, vectors) {
      for (const [hash, vector] of vectors) stored.set(hash, vector);
    },
  };
  return { cache, stored };
}

describe("meaning search over memory entries", () => {
  it("finds an entry the words miss and fuses it with the word ranking", async () => {
    const { embedder } = fakeEmbedder("fusion");
    const meaning = createMeaningRanker({ embedder });
    const words = await rankForTurn(entries, { text: "what should I cook tonight" });
    expect(words).toEqual([]);
    const fused = await rankForTurn(entries, { text: "what should I cook tonight" }, meaning);
    expect(fused[0]?.entry.text).toContain("vegetarian");
  });

  it("rewards an entry that both rankings place high", () => {
    const [a, b, c] = entries.map((item) => ({ item, score: 1 }));
    const fused = fuseRankings(
      [
        [b!, a!],
        [a!, c!],
      ],
      (item) => item.text,
    );
    expect(fused.map(({ item }) => item.text)).toEqual([a, b, c].map((x) => x!.item.text));
  });

  it("falls back to the word ranking when the server fails, then waits before asking again", async () => {
    let calls = 0;
    const embedder: MemoryEmbedder = {
      id: "down",
      model: "fake",
      async embed() {
        calls += 1;
        throw new Error("connection refused");
      },
    };
    let clock = 0;
    const meaning = createMeaningRanker({ embedder, now: () => clock });
    const query = { text: "jazz" };
    const plain = await rankForTurn(entries, query);
    expect(await rankForTurn(entries, query, meaning)).toEqual(plain);
    expect(await rankForTurn(entries, query, meaning)).toEqual(plain);
    expect(calls).toBeGreaterThan(0);
    const first = calls;
    clock += 31_000;
    await rankForTurn(entries, query, meaning);
    expect(calls).toBeGreaterThan(first);
  });

  it("falls back when the server misses the deadline", async () => {
    const embedder: MemoryEmbedder = {
      id: "slow",
      model: "fake",
      embed: async (_texts, signal) => {
        signal.throwIfAborted();
        return [];
      },
    };
    const meaning = createMeaningRanker({ embedder });
    expect(
      await meaning(entries, (entry) => entry.text, "jazz", { signal: AbortSignal.abort() }),
    ).toBeUndefined();
  });

  it("embeds each entry once and reuses the cache after a restart", async () => {
    const { cache, stored } = memoryCache();
    const first = fakeEmbedder("cache-a");
    await createMeaningRanker({ embedder: first.embedder, cache })(
      entries,
      (entry) => entry.text,
      "cook",
    );
    expect(first.calls.flat().filter((text) => text.includes("jazz"))).toHaveLength(1);
    expect(stored.size).toBe(entries.length);
    await createMeaningRanker({ embedder: first.embedder, cache })(
      entries,
      (entry) => entry.text,
      "dinner",
    );
    expect(first.calls.flat().filter((text) => text.includes("jazz"))).toHaveLength(1);
    // A new process has no live vectors, only the cache.
    const second = fakeEmbedder("cache-b");
    await createMeaningRanker({ embedder: second.embedder, cache })(
      entries,
      (entry) => entry.text,
      "cook",
    );
    expect(second.calls.flat().filter((text) => text.includes("jazz"))).toHaveLength(0);
  });
});

describe("the embedding endpoint", () => {
  it("waits ten minutes before asking a server that lacks the model, not thirty seconds", async () => {
    let calls = 0;
    const embedder = openAiCompatibleEmbedder({
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "m",
      fetch: async () => {
        calls += 1;
        return new Response('{"error":"model not found"}', { status: 404 });
      },
    });
    let clock = 0;
    const meaning = createMeaningRanker({ embedder, now: () => clock });
    const rank = () => meaning(entries, (entry) => entry.text, "jazz");
    expect(await rank()).toBeUndefined();
    const first = calls;
    clock = 60_000;
    expect(await rank()).toBeUndefined();
    expect(calls).toBe(first);
    clock = 11 * 60_000;
    await rank();
    expect(calls).toBeGreaterThan(first);
  });

  const env = {};

  it("is on for the local server without any setting, and off for models served elsewhere", () => {
    expect(memoryEmbedderFor({ provider: "local" }, {})?.model).toBe("nomic-embed-text");
    expect(
      memoryEmbedderFor(
        { provider: "openai-compatible", baseUrl: "https://api.example.com/v1" },
        env,
      ),
    ).toBeUndefined();
    expect(
      memoryEmbedderFor(
        {
          provider: "openai-compatible",
          baseUrl: "http://192.168.1.5:11434/v1",
          allowPrivateEndpoint: true,
        },
        env,
      ),
    ).toBeDefined();
  });

  it("refuses a private endpoint the connection owner did not allow", () => {
    expect(
      memoryEmbedderFor(
        { provider: "openai-compatible", baseUrl: "http://192.168.1.5:11434/v1" },
        env,
      ),
    ).toBeUndefined();
  });

  it("posts to /embeddings and returns normalised vectors in order", async () => {
    let seen: { url: string; body: unknown; auth: string | null } | undefined;
    const embedder = openAiCompatibleEmbedder({
      baseUrl: "http://127.0.0.1:11434/v1/",
      model: "m",
      apiKey: "k",
      fetch: async (url, init) => {
        seen = {
          url: String(url),
          body: JSON.parse(String(init?.body)),
          auth: new Headers(init?.headers).get("authorization"),
        };
        return Response.json({
          data: [
            { index: 1, embedding: [0, 2] },
            { index: 0, embedding: [3, 4] },
          ],
        });
      },
    });
    const [a, b] = await embedder.embed(["a", "b"], AbortSignal.timeout(1000));
    expect(seen).toEqual({
      url: "http://127.0.0.1:11434/v1/embeddings",
      body: { model: "m", input: ["a", "b"] },
      auth: "Bearer k",
    });
    expect(Array.from(a!)).toEqual([0.6000000238418579, 0.800000011920929]);
    expect(Array.from(b!)).toEqual([0, 1]);
  });
});
