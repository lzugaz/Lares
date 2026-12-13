/**
 * A cross-encoder behind a rerank endpoint: the bundled `serve/rerank_server.py`, Hugging Face
 * text-embeddings-inference, or llama.cpp's `llama-server --reranking`. The request carries both
 * `texts` (TEI) and `documents` (llama.cpp, Jina) and either response shape is read.
 */
export async function rerank(
  baseUrl: string,
  query: string,
  texts: string[],
  signal?: AbortSignal,
): Promise<number[]> {
  if (!texts.length) return [];
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/rerank`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, texts, documents: texts, top_n: texts.length }),
    signal,
  });
  if (!response.ok) throw new Error(`Reranker: HTTP ${response.status} ${await response.text()}`);
  const body = (await response.json()) as
    | Array<{ index: number; score: number }>
    | { results: Array<{ index: number; relevance_score: number }> };
  const scores = new Array<number>(texts.length).fill(Number.NEGATIVE_INFINITY);
  if (Array.isArray(body)) for (const { index, score } of body) scores[index] = score;
  else for (const { index, relevance_score } of body.results) scores[index] = relevance_score;
  return scores;
}
