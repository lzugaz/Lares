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

The first version of `smoke.sh` ran Ollama, Laya, the reranker and the runner all at once. On Apple silicon they share unified memory, so a 16 GB Mac can run out and hang. The script now runs three stages, one heavy server at a time (A: Ollama only; B: reranker only; C: Laya only, with `bm25-laya`, `bm25-laya-prob`, `bm25-laya-fuse`, `hybrid-laya`, `hybrid-laya-prob`, `hybrid-laya-fuse`, `shipped-laya`), unloads Ollama's models between stages, and checks first:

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

### Rerun the smoke test with the probability conditions

Stage C counts as finished only for the conditions it ran, so after an older run the same command runs stage C again and adds only the missing rows (`bm25-laya-prob`, `hybrid-laya-prob`); stages A and B are skipped and no `--fresh` is needed. Use the same run id (`smoke-safe`, or `smoke-small` with `--small --with-laya`) so the rows join the earlier ones:

```sh
SMOKE_DECISION_DEADLINE_MS=10000 bash research/memory-eval/smoke.sh
pnpm exec tsx research/memory-eval/src/cli.ts analyze --run smoke-safe   # then read the "Laya signal" section of runs/smoke-safe/report.md
```

`SMOKE_DECISION_DEADLINE_MS` (default 1500, the product's) is passed to the runner as `--decision-deadline-ms`. It sets the deadline of the `-prob` conditions' own Laya calls (the study cuts the request at that time instead of the adapter's fixed 3 s), so quality is measured without timeouts. The product conditions (`bm25-laya`, `hybrid-laya`, `shipped-laya`) call the product's `decideRelevant`, whose 1500 ms deadline is not configurable and stays in force; the report counts calls at the product deadline separately, so the latency story stays honest. Each `-prob` row records the deadline it used (`info.deadlineMs`). Rows made before this change recorded no pool, so the signal analysis lists them as skipped; the new `-prob` rows (and `-laya` rows rerun in a new run) are joined exactly.

Directly: `pnpm exec tsx research/memory-eval/src/cli.ts run --dataset synthetic --conditions bm25-laya-prob,hybrid-laya-prob --model qwen3:1.7b --num-ctx 8192 --decision-deadline-ms 10000 --run smoke-safe` (Ollama and Laya running).

### Rerun the smoke test with the fusion conditions

`bm25-laya-fuse` and `hybrid-laya-fuse` fuse the base rank with the rank by P(needed) instead of replacing it (reciprocal rank fusion, k = 60, equal weights, fixed in advance: PLAN.md, Deviations). Stage C counts as finished only for the conditions it ran, so the same command adds only the two missing conditions (Laya's answers for the other conditions are not asked again). Same run id as before, no `--fresh`:

```sh
SMOKE_DECISION_DEADLINE_MS=10000 bash research/memory-eval/smoke.sh
pnpm exec tsx research/memory-eval/src/cli.ts analyze --run smoke-safe
```

Read `runs/smoke-safe/report.md`: the exploratory H2 table now has the `-fuse` rows, and the "Laya signal" section has a table, "Does Laya add information beyond the base ranking?", with the AUC of the base rank, of P(needed), and of their logistic combination scored out of fold (leaving one conversation out), plus the gain over the base. On the 20-question synthetic set there are only a few conversations, so the combined AUC may be blank; it is meant for LoCoMo.

### The probability conditions and the Laya signal

`decideRelevant` trusts only answers with `route: "auto"`, and Laya returns almost none, so every `*-laya` condition selects what its base selects. `bm25-laya-prob` and `hybrid-laya-prob` ask the same question of the same 12 candidates but ignore route and abstain: they re-rank the pool by P(needed) (`probability` for `needed`, `1 - probability` for `not_needed`). Ties, and entries without an answer, keep the base order (unanswered after answered); a failed call leaves the base order. An abstained answer's probability is used as it is.

The report's "Laya signal" section joins every answer `e<i>` to the pool entry it was about (the row records `info.poolIds` and `info.poolSources` in question order) and to whether that entry carries gold evidence, then gives per condition: ROC AUC of P(needed) against gold relevance with a 95% bootstrap CI over conversations, the AUC split by route and by abstain, the route/abstain mix, a calibration table in deciles, and timeouts at the product deadline. **Reading the AUC:** 0.5 is no signal (a coin flip); 1.0 is a perfect ranking. Signal exists when the CI's lower bound is above 0.5 (rough guide: 0.55 to 0.65 weak, 0.65 to 0.8 useful, above 0.8 strong). If the AUC is high while recall of `*-laya-prob` is not better than its base, the base ranking is already as good. A calibration table far off the diagonal means the probabilities rank but are not probabilities. The paired H2 comparisons of the `-prob` conditions are an exploratory family of their own with Holm correction (see PLAN.md, Deviations).

### Training pairs for a later checkpoint

Nothing is trained here. `export-relevance` writes the data a relevance fine-tune would need:

```sh
E="pnpm exec tsx research/memory-eval/src/cli.ts"
$E export-relevance --dataset locomo --split train    # -> data/relevance/locomo-train.jsonl
$E export-relevance --dataset locomo --split test     # -> data/relevance/locomo-test.jsonl
```

The first line is a header (dataset hash, split seed, the lists of train and test conversations, the label rule); every other line is one pair: `message` (the question), `earlier` (null: the question sets have no earlier turns), `entry` (the memory line as Laya is shown it), `label` (`needed` when the entry carries gold evidence for the question, else `not_needed`), `entryId`, `questionId`, `conversation`, `inPool`. Negatives are the other entries of the product's candidate pool (BM25 top 12 topped up with the newest), so training sees the hard cases Laya weighs; positives are all gold entries, whether or not the pool holds them. Questions with no reachable gold evidence are left out, and adversarial questions are excluded.

**Contamination rule.** The split is by conversation, fixed by a seed recorded in the header (seed 20250601, 30% of conversations held out, so 3 of LoCoMo's 10), so train and test never share a conversation or its memory entries. Train only on `--split train`. Any model trained on it may be evaluated only on questions of the conversations listed under `conversations.test`: the study's own `--split test` is a question-level split inside all ten conversations, so a run over it would include conversations the model trained on. Report such a checkpoint on the held-out conversations only (filter by conversation), as a condition separate from the shipped Laya, and state the training data in the write-up (PLAN.md section 9, item 5).

`serve/rerank_server.py` takes `--device cpu|mps` (default cpu), `--batch-size` (default 8) and `--max-length` (default 384); it caps `PYTORCH_MPS_HIGH_WATERMARK_RATIO` at 0.5 for MPS and sets `OMP_NUM_THREADS` to at most 4. Smoke runs use their own run ids (`smoke-safe`, `smoke-small`) because their model and context settings differ from the defaults; a run directory refuses to mix settings.

## The main LoCoMo run (`main.sh`)

`main.sh` is the confirmatory retrieval run on LoCoMo observations, `--split test`, seed 1, no adversarial questions: **1,225 questions**, above the roughly 470 PLAN.md section 7 needs to detect a 5-point accuracy difference. It shares `lib.sh` with `smoke.sh`, so it has the same preflight (refuses under 16 GB unless `--small`, refuses while heavy apps or loaded models run), one heavy server at a time, the 1.5 GB-free watchdog (`runs/main-logs/memory.log`), resume state (`runs/<run>/main-stages`), `--fresh` and `--small`. It downloads LoCoMo if it is missing. The `-prob` and `-fuse` Laya calls use a 10 s deadline (`MAIN_DECISION_DEADLINE_MS`); the product conditions keep 1.5 s.

```sh
# Print the plan, the stage and condition lists and the time estimate; starts and writes nothing.
bash research/memory-eval/main.sh --dry-run

# Retrieval, stages A (Ollama), B (reranker), C (Laya, 7 conditions). Rerun the same command to resume.
bash research/memory-eval/main.sh

# Only some stages, or a documented subsample (the first N of the seeded order; a larger N later is a superset).
bash research/memory-eval/main.sh --stages A,C
bash research/memory-eval/main.sh --limit 600

# Add the answer stage D (qwen3:1.7b, the nine conditions PLAN.md lists), from the stored selections.
bash research/memory-eval/main.sh --answers        # or: --stages D after A to C are done

# Report: tables, bootstrap CIs, exploratory H2 (with -fuse), the Laya signal section.
pnpm exec tsx research/memory-eval/src/cli.ts analyze --run locomo-main
```

Estimated runtime on a 16 GB M-series Mac, from the smoke timings (Laya about 1.35 s per question and condition, reranker about 0.35 s, chat-model selector about 0.8 s, the other selectors under 0.05 s). Stage C has 7 conditions but 5 call-sets: the `-prob` and `-fuse` conditions of one family (`bm25`, `hybrid`) ask Laya the identical questions, so the second to run for an item reuses the first's call (`decision-cache.jsonl` in the run directory; the row records `info.decisionShared`). The product conditions never share their calls.

| stage                          | per question | 1,225 questions                              |
| ------------------------------ | ------------ | -------------------------------------------- |
| A, Ollama only (7 conditions)  | about 1.1 s  | about 23 min, plus about 2 min to embed once |
| B, reranker                    | about 0.35 s | about 8 min                                  |
| C, Laya (5 call-sets x 1.35 s) | about 6.75 s | about 2 h 17 min                             |
| A + B + C with server starts   |              | about 2 h 54 min                             |
| D, answers (planning guess)    | about 26 s   | about 8 h 50 min, resumable, overnight       |

The D figure is not measured: it scales README's answer times (full memory about 10 s with its warm repeat, eight selected-memory answers about 2 s each). `--dry-run` prints these for any `--limit`. Stage D answers only selections already stored, so run A to C first. The judge stage needs an external endpoint and is not in the script: continue with steps 3 to 5 under Run below, using `--run locomo-main` (and `--model` as the run used).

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
ALL=full,recency,bm25,embed,hybrid,hybrid-ce,hybrid-llm,bm25-laya,bm25-laya-prob,hybrid-laya,hybrid-laya-prob,bm25-laya-fuse,hybrid-laya-fuse,shipped,shipped-laya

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

Useful options: `--limit 50` (a prefix of the seeded order, so it can be raised later), `--k`, `--budget-tokens`, `--num-ctx`, `--embed-model`, `--include-adversarial`, `--decision-deadline-ms` (deadline of the `-prob` conditions' Laya calls, default 1500; `10000` for quality without timeouts), `--decisions stub` (plumbing only, never for results), `--judge-extra '{"reasoning_effort":"low"}'`.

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
- `smoke.sh`, `main.sh` staged runners for a Mac, sharing `lib.sh` (preflight, watchdog, servers, resume state)
- `src/analyze/` report, the Laya signal section (AUC, calibration) and statistics wiring; `src/metrics/` retrieval metrics and statistics (unit-tested: `npx vitest run --root . research/memory-eval`)
- `serve/rerank_server.py` the cross-encoder endpoint
