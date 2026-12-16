# Memory selection study

A rerunnable experiment that tests whether Laya-based memory selection makes answers from long-term memory faster and better for small local models. The hypotheses, analysis and failure criteria are fixed in [PLAN.md](PLAN.md); read it first. This folder holds code and docs only: datasets, model weights and results stay out of git (`data/` and `runs/` are ignored).

## What runs where

| piece                     | what                                                                             | where             |
| ------------------------- | -------------------------------------------------------------------------------- | ----------------- |
| runner                    | `src/cli.ts` (TypeScript, run with the repo's `tsx`)                             | this repo         |
| chat and embedding models | Ollama (`qwen3:4b` / `qwen3:1.7b` / `qwen3:8b`, `qwen3-embedding:0.6b`)          | `127.0.0.1:11434` |
| Laya                      | `laya-serve` from `laya[serve]==0.6.0`, the version `infra/laya/Dockerfile` pins | `127.0.0.1:8123`  |
| cross-encoder             | `serve/rerank_server.py` (`BAAI/bge-reranker-v2-m3`)                             | `127.0.0.1:8124`  |
| judge                     | any OpenAI-compatible chat endpoint                                              | your choice       |

Selection code is the product's own: the runner imports `memory-index.ts`, `memory-selection.ts` and the Laya adapter from `packages/adapters`, so a change there is what gets measured.

## Setup on a Mac (once, about 30 minutes, mostly downloads)

```sh
# 1. Repo dependencies (from the repo root). The Laya adapter's imports reach the generated
#    database client, so generate it once. This folder is the workspace package @lares/memory-eval.
pnpm install && pnpm db:generate

# 2. Ollama: install the app from ollama.com (or `brew install ollama`), start it, then pull
#    about 6 GB of models.
ollama pull qwen3:4b && ollama pull qwen3:1.7b && ollama pull qwen3-embedding:0.6b
ollama pull qwen3:8b            # only for the secondary model run (5.2 GB)

# 3. Python for Laya and the reranker (about 3 GB with torch).
python3 -m venv research/memory-eval/.venv
research/memory-eval/.venv/bin/pip install "laya[serve]==0.6.0" sentence-transformers

# 4. Data: LoCoMo (3 MB) and LongMemEval-S (277 MB), pinned and hash-checked.
pnpm exec tsx research/memory-eval/src/cli.ts download --dataset locomo
pnpm exec tsx research/memory-eval/src/cli.ts download --dataset longmemeval-s
```

LongMemEval's first download prints its sha256; put it in `src/datasets/sources.ts` (it could not be checked when this was written) so later downloads are verified.

## If your Mac froze (read this before running anything)

The first version of `smoke.sh` ran Ollama, Laya, the reranker and the runner all at once. On Apple silicon they share unified memory, so a 16 GB Mac can run out and hang. The script now runs three stages, one heavy server at a time (A: Ollama only; B: reranker only; C: Laya only), unloads Ollama's models between stages, and checks first:

- It prints total RAM and available memory (free + inactive + speculative pages), refuses on under 16 GB (unless `--small`), and stops if the Lares app, a loaded Ollama model, LM Studio, a VM or a leftover server is running. Quit them and rerun.
- It starts its own Ollama with `OLLAMA_MAX_LOADED_MODELS=1` and `OLLAMA_NUM_PARALLEL=1`. If the Ollama app is already running those settings cannot apply: quit the app (menu bar > Quit) and rerun.
- A watchdog logs memory every 5 s to `runs/smoke-logs/memory.log` (time, stage, available MB, free %, top three processes). Under about 1.5 GB free it kills the server and the run and names the stage. If the Mac still crashes, the last lines of that file show the stage.
- Every background process is killed on exit, Ctrl-C or kill.
- Rerunning resumes: result rows are fsynced one at a time (a half-written last line is ignored), finished stages are skipped, and downloads are not repeated. `--fresh` moves the old run aside to `runs/<run>.old-<time>` and starts over.

```sh
bash research/memory-eval/smoke.sh              # 16 GB or more: stages A, B, C (qwen3:1.7b, num_ctx 8192, CPU reranker)
bash research/memory-eval/smoke.sh --small      # smallest models (qwen3:0.6b, num_ctx 4096), stage A only
bash research/memory-eval/smoke.sh --small --with-laya   # same models, plus stages B and C
bash research/memory-eval/smoke.sh --fresh      # start over (old run kept)
```

`serve/rerank_server.py` takes `--device cpu|mps` (default cpu), `--batch-size` (default 8) and `--max-length` (default 384); it caps `PYTORCH_MPS_HIGH_WATERMARK_RATIO` at 0.5 for MPS and sets `OMP_NUM_THREADS` to at most 4. Smoke runs use their own run ids (`smoke-safe`, `smoke-small`) because their model and context settings differ from the defaults; a run directory refuses to mix settings.

## Start the servers (each in its own terminal)

For the full study runs only; use `smoke.sh` for the smoke test. Start one at a time on a 16 GB Mac, and add `--device cpu` (the default) to the reranker.

```sh
# Laya: weights (about 2 GB) download on the first request.
LAYA_HOST=127.0.0.1 LAYA_PORT=8123 LAYA_VEGA_DEFAULT=1 research/memory-eval/.venv/bin/laya-serve

# Cross-encoder baseline (CPU by default; `--device mps` to use the GPU).
research/memory-eval/.venv/bin/python research/memory-eval/serve/rerank_server.py --port 8124
```

Check: `curl 127.0.0.1:8123/health` and `curl 127.0.0.1:8124/health`. Quit other heavy apps and keep the Mac on power for latency runs.

## Run

All commands from the repo root; `E="pnpm exec tsx research/memory-eval/src/cli.ts"`. A run writes to `research/memory-eval/runs/<run>/`: `config.json` (settings that must not change within a run), `invocations/*.json` (git SHA, hardware, Ollama/model digests, Laya and reranker health, peak memory per invocation), and `retrieval.jsonl`, `answers.jsonl`, `judgments.jsonl` (one row per condition and question). Rerunning the same command resumes: finished rows are skipped, failed rows retried. A run refuses to mix settings; use a new `--run` for new settings.

```sh
ALL=full,recency,bm25,embed,hybrid,hybrid-ce,hybrid-llm,bm25-laya,hybrid-laya,shipped,shipped-laya

# 0. Smoke test (a few minutes): the product's synthetic 191-entry set, retrieval only. Use the
#    staged script, not all servers at once: bash research/memory-eval/smoke.sh

# 1. Stage 1, retrieval, confirmatory (H2, H4): every test question, all selectors.
$E run --dataset locomo --split test --conditions $ALL --reranker-url http://127.0.0.1:8124 --run locomo-test
$E run --dataset longmemeval-s --split test --conditions $ALL --reranker-url http://127.0.0.1:8124 --run lme-test

# 2. Stage 2, answers (H1, H3) with the primary model, same run so selections are reused.
$E run --dataset locomo --split test --model qwen3:4b --stages answer \
  --conditions full,bm25,hybrid,hybrid-ce,hybrid-llm,bm25-laya,hybrid-laya,shipped,shipped-laya --run locomo-test

# 3. Judge (any OpenAI-compatible endpoint; the key, if any, in JUDGE_API_KEY).
JUDGE_API_KEY=... $E run --dataset locomo --split test --model qwen3:4b --stages judge \
  --conditions full,bm25,hybrid,hybrid-ce,hybrid-llm,bm25-laya,hybrid-laya,shipped,shipped-laya \
  --judge-url https://<endpoint>/v1 --judge-model <judge model> --run locomo-test

# 4. Validate the judge before trusting accuracy: label 100 blind answers by hand.
$E judge-sample --run locomo-test --n 100
#    edit runs/locomo-test/judge-labels.jsonl: set "human" to true/false and "labeller" on each line

# 5. Report: tables, bootstrap CIs, McNemar, Holm, judge agreement.
$E analyze --run locomo-test      # writes runs/locomo-test/report.md
```

The `--model` and `--conditions` given at the retrieval stage define the run: `hybrid-llm` uses the chat model to select, so give the same `--model` in every stage of a run. For the secondary models, use one run per model (`--run locomo-test-1.7b`, ...). For tuning anything (K, budget, prompts), use `--split dev` only, and log the change under Deviations in PLAN.md.

Useful options: `--limit 50` (a prefix of the seeded order, so it can be raised later), `--k`, `--budget-tokens`, `--num-ctx`, `--embed-model`, `--include-adversarial`, `--decisions stub` (plumbing only, never for results), `--judge-extra '{"reasoning_effort":"low"}'`.

## Time estimates

The left column was measured in the pipeline check on a 4-core x86 CPU with no GPU and `qwen3:1.7b`. The Mac column is a planning guess scaled from it; replace it after the smoke test.

| step                                                                                                                        | 4-core CPU, no GPU (measured)                          | 16 GB M-series Mac (estimate)     |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------- |
| Smoke test, 20 turns x 11 conditions                                                                                        | 1 min                                                  | under 1 min                       |
| Embedding index, LoCoMo (2,541 observations), once, cached                                                                  | 3 min                                                  | about 1 min                       |
| Retrieval, all 11 conditions, per question                                                                                  | about 7 s (chat-model selector 3 s, cross-encoder 1 s) | 2 to 4 s                          |
| Retrieval, LoCoMo test (1,225 questions)                                                                                    | about 2.5 h                                            | 1 to 1.5 h                        |
| Retrieval, LongMemEval-S test (about 400 questions, about 500 turns each; embedding the haystacks dominates the first time) | not run                                                | 3 to 5 h                          |
| Answer, full memory (about 9k prompt tokens), no cached prefix                                                              | about 90 s                                             | 10 to 20 s with `qwen3:4b`        |
| Answer, full memory, cached prefix (measured for every full answer)                                                         | about 4.5 s                                            | 1 to 3 s                          |
| Answer, selected memory (about 500 prompt tokens)                                                                           | about 3.5 s                                            | 1 to 3 s                          |
| Answers, LoCoMo test, 9 conditions, one model                                                                               | -                                                      | 8 to 12 h (overnight; it resumes) |
| Judge, LoCoMo test, 9 conditions, hosted judge                                                                              | -                                                      | about 1 h                         |

## Pipeline check (not results)

The harness was exercised end to end on a CPU-only Linux box with `qwen3:1.7b`, a **stub** in place of Laya (Laya's weights could not be downloaded there) and a **1.7B placeholder judge**. Those numbers only show that every stage runs and the report renders; the report marks them as such. No number from that check is a finding.

## Layout

- `src/datasets/` dataset adapters (synthetic, LoCoMo observations and turns, LongMemEval-S), pinned sources
- `src/memory/` corpus building on the product's index, embeddings, the selectors
- `src/clients/` Ollama, OpenAI-compatible judge, reranker, decision engine (real Laya adapter or the marked stub)
- `src/prompts/` versioned answer, judge and chat-model-selection prompts
- `src/run/` runner, resumable JSONL store, hardware and memory recording
- `src/analyze/` report and statistics wiring; `src/metrics/` retrieval metrics and statistics (unit-tested: `npx vitest run --root . research/memory-eval`)
- `serve/rerank_server.py` the cross-encoder endpoint
