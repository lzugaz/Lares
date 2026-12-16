# Study plan: does a fast decision model make memory for small local models faster and better?

Status: **pre-registered, no results yet.** Written before any confirmatory run. Everything below (hypotheses, primary metrics, margins, tests, sample sizes, failure criteria) is fixed at the commit that adds this file. Any later change is listed under "Deviations" at the end with its date and reason, and analyses that depend on it are reported as exploratory.

The pipeline check numbers produced while building the harness (synthetic set, a 30-question LoCoMo slice, CPU only, a stub in place of Laya, a 1.7B placeholder judge) are not results and must not be reported as such.

## 1. Question

Lares shows a model on the operator's own hardware only the memory entries a turn needs (`selectTurnMemory` in `packages/adapters/src/memory/memory-selection.ts`): the entries with an end, the three newest, and up to 8 more ranked by BM25 over the shipped index (`memory-index.ts`). When a decision engine is configured, Laya answers `needed` / `not_needed` for each of the top 12 candidates in one batched pass (`memory-relevance-v1`), with a 1.5 s deadline and a fallback to the word ranking.

The paper question: **for small local chat models, does Laya-based selection make answers from long-term memory (a) cheaper and faster than showing all memory, without losing accuracy, and (b) better than standard ways to select memory at a comparable cost?** Either answer is publishable only if the comparison is fair; a negative result is a valid outcome of this plan.

## 2. Hypotheses

Each hypothesis has one primary test. Everything not listed as primary is exploratory and reported as such.

- **H1 (cheaper, not worse).** With `hybrid-laya` selection, the prompt sent to the chat model has at least 50% fewer tokens than with full memory (upper 95% CI bound of the token ratio <= 0.50), and answer accuracy is non-inferior to full memory with a margin of 3 points (lower 95% CI bound of accuracy(hybrid-laya) - accuracy(full) > -0.03).
  - Primary: LoCoMo observations, test split, chat model `qwen3:4b`.
  - Secondary (each reported, Holm-corrected as a family): `bm25-laya` and `shipped-laya` vs full; the same on `qwen3:1.7b` and `qwen3:8b`.
  - LongMemEval-S is not used for H1: its haystacks (about 115k tokens) do not fit these models' context, so "full" there means "full, cut by the runtime". It is reported only as a descriptive row.
- **H2 (better selection).** On evidence recall of the shown selection at K = 5, `hybrid-laya` is better than (a) `hybrid` (no rerank), (b) `hybrid-ce` (a standard cross-encoder reranker over the same 12 candidates), and (c) `hybrid-llm` (the chat model itself choosing among the same 12 candidates). Also `bm25-laya` vs `bm25`.
  - Primary: the four paired recall differences, LoCoMo observations and LongMemEval-S, test split, Holm-corrected across the 4 comparisons x 2 datasets = 8 tests.
  - "Better" for the paper's claim means: significantly better than `hybrid` and not significantly worse than `hybrid-ce` and `hybrid-llm`, **while** faster than `hybrid-llm` (H3). Beating `hybrid` alone is not enough to claim Laya adds value over a cheap reranker.
- **H3 (fast enough on consumer hardware).** On the primary Mac (section 6), `hybrid-laya` selector latency has p95 <= 1.5 s (the product deadline) with a fallback rate below 5%, and mean per-question end-to-end time (selection + answer, no cached prefix) is lower than full memory (paired bootstrap CI of the difference below 0) and lower than `hybrid-llm`.
  - Prefix caching: full memory is the same from turn to turn, so after the first turn a runtime can reuse its cached prefix, while selected memory changes every turn. Every request is therefore measured with no cached prefix (a per-request tag heads the prompt), and full memory is also measured warm (the same request repeated at once). The report gives selection vs warm full as well; if selection is not faster than warm full, the latency claim is limited to first turns and turns after memory changed, and the paper says so.
- **H4 (meaning-only matches).** Hybrid lexical + embedding candidates (reciprocal rank fusion) recover evidence that lexical candidates miss: recall of `hybrid` > `bm25`, and `hybrid-laya` > `bm25-laya`, on both datasets (Holm across the 4 tests). The synthetic set's "What should I cook tonight?" vs "vegetarian" is the motivating case, not the evidence.

## 3. Conditions

All selectors run on the product's own entry parsing (`memoryEntries`) and BM25 (`rankMemoryEntries`), imported, not copied. The Laya conditions call the product's own `candidates` and `decideRelevant` (exported for this study; no behavior change). Every ranked selector's list is cut the same way: the first K = 5 entries, skipping any that would pass a 1,000-token memory budget (the product's `take`, in tokens instead of bytes). Candidate pools for every reranker are the same 12 entries the product weighs.

| id                                    | what                                                                                                                                                                                 | needs                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `full`                                | all entries, no selection                                                                                                                                                            | -                            |
| `recency`                             | newest K                                                                                                                                                                             | -                            |
| `bm25`                                | shipped BM25 ranking                                                                                                                                                                 | -                            |
| `embed`                               | cosine similarity, Ollama embedding model (`qwen3-embedding:0.6b`)                                                                                                                   | Ollama                       |
| `hybrid`                              | reciprocal rank fusion (k = 60) of `bm25` and `embed`                                                                                                                                | Ollama                       |
| `hybrid-ce`                           | `hybrid` top 12 reranked by a cross-encoder (`BAAI/bge-reranker-v2-m3`, Apache 2.0, runs on CPU)                                                                                     | reranker                     |
| `hybrid-llm`                          | `hybrid` top 12; the chat model lists the needed ones (structured JSON output)                                                                                                       | Ollama                       |
| `bm25-laya`                           | shipped candidates (BM25 top 12, topped up with newest) + Laya `needed` / `not_needed`                                                                                               | Laya                         |
| `hybrid-laya`                         | `hybrid` top 12 + Laya                                                                                                                                                               | Ollama, Laya                 |
| `bm25-laya-prob` / `hybrid-laya-prob` | the same pool as `bm25-laya` / `hybrid-laya`, re-ranked by Laya's P(needed) whatever its route or abstain flag (exploratory, see Deviations)                                         | Laya (and Ollama for hybrid) |
| `bm25-laya-fuse` / `hybrid-laya-fuse` | the same pool; reciprocal rank fusion (k = 60, the `hybrid` constant) of the base rank and the rank by Laya's P(needed); no answer keeps the base rank (exploratory, see Deviations) | Laya (and Ollama for hybrid) |
| `shipped`                             | `selectTurnMemory` exactly as shipped, no decision engine (core entries + 8 relevant, 4096-byte budget)                                                                              | -                            |
| `shipped-laya`                        | `selectTurnMemory` exactly as shipped, with Laya                                                                                                                                     | Laya                         |

Notes fixed in advance:

- Laya and the chat-model selector may return fewer than K entries (they drop what they judge unneeded); the cross-encoder always fills K. That asymmetry is the point of comparison (tokens vs recall) and is reported through "entries shown" and memory tokens next to recall.
- In `hybrid-laya`, an entry Laya is unsure about is kept when its candidate score is positive, which for the fused ranking is every candidate; so Laya can only remove entries it is sure about. In `bm25-laya` this matches the product (unsure entries are kept only when words matched).
- Laya runs with the product deadline (1.5 s) and fallback. Fallbacks are counted per question. If the fallback rate exceeds 5%, H2 is additionally reported on the questions without a fallback (exploratory).
- Document embeddings are an index cost (a real deployment embeds an entry when it is written) and are reported apart; the query embedding counts toward per-turn latency.

## 4. Data

| set                                                  | source                                                                                           | license                                                                         | use                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| LoCoMo (`locomo10.json`)                             | github.com/snap-research/locomo, commit `3eb6f2c`, sha256 `79fa87e9...`                          | CC BY-NC 4.0 (non-commercial; research use; do not redistribute converted data) | primary                                                                                             |
| LongMemEval-S cleaned (`longmemeval_s_cleaned.json`) | huggingface.co/datasets/xiaowu0162/longmemeval-cleaned, revision `98d7416`                       | MIT                                                                             | primary for H2/H4                                                                                   |
| Synthetic                                            | `packages/adapters/src/memory/memory-selection.test-support.ts` (191 entries, 20 labelled turns) | Apache 2.0 (this repo)                                                          | smoke test only; it was written while designing the shipped selection, so it is not a fair test set |

Conversion (`src/datasets/`):

- **LoCoMo, observations (primary).** The release's per-session observations (short facts, each citing the dialogue turn it came from) become memory entries `fact (saved YYYY-MM-DD)` under a `## Session n` heading. This is the closest public analogue of the notes Lares memory keeps. Gold evidence = the question's `evidence` turn ids; an entry is evidence when it cites one of them. Some gold turns are cited by no observation (20.4% of gold evidence ids across the 1,540 questions): recall is measured over the gold ids some entry carries, and the coverage is reported. Category 5 (adversarial, 446 questions) is excluded from the primary analysis as is usual for this set and reported separately with `--include-adversarial`. 1,540 questions in 10 conversations remain (315 dev, 1,225 test).
- **LoCoMo, turns (`locomo-turns`, exploratory).** Every dialogue turn is an entry. Raw transcripts as memory.
- **LongMemEval-S.** 500 questions, each with its own haystack of about 50 sessions. Each turn becomes one or more entries (turns longer than 600 characters are split at sentence ends), carrying its turn id and session id. Gold = turns marked `has_answer`, or the answer sessions when none is marked. Abstention questions (`_abs`, 30) have no evidence; they count for accuracy, not recall.
- Categories: LoCoMo categories are mapped as released (1 multi-hop, 2 temporal, 3 open-domain, 4 single-hop, 5 adversarial). This mapping has been reported inconsistently in follow-up papers; the report prints per-category results under the release's numbers and the paper states the mapping.
- **Split.** A fixed fifth of question ids (sha256 of the id, first byte mod 5 = 0) is the dev split; all tuning (K, budget, pool size, prompts, thresholds) uses only dev. Confirmatory runs use `--split test`. LoCoMo has only 10 conversations, so dev and test questions share conversations; tuning can see the memories but never the test questions.

## 5. Metrics

Stage 1, retrieval (no chat model needed):

- **Evidence recall of the shown selection** (primary for H2, H4): share of reachable gold evidence ids carried by some shown entry. Evidence split over several entries is counted once.
- All-evidence-shown rate, precision of the selection (share of shown entries that carry gold evidence; empty selections are left out and counted), MRR and recall@{1,3,5,10} of the ranked list before the cut, entries shown, memory tokens (product estimator `estimateTextTokens` over the product's own rendering `buildAgentMemoryPrompt`), selector latency p50 / p95, fallback rate, errors.

Stage 2, end to end:

- **Answer accuracy** (primary for H1): an LLM judge with a versioned rubric (`src/prompts/judge.prompt.ts`, `memory-answer-judge-v1`) compares the response with the gold answer, blind to the condition. Abstention questions are correct when the response says it does not know.
- Prompt tokens as counted by the model (`prompt_eval_count`), whether the prompt exceeded the context, time to first token, answer time, selection + answer time, model load time (excluded by a warm-up), peak memory (Ollama's loaded model sizes; RSS of the serving processes sampled each second, a lower bound, and on Apple silicon GPU memory is not all in RSS).

Chat settings: Ollama, temperature 0, fixed seed, thinking off, fixed context of 16,384 tokens (changing it reloads the model), at most 256 answer tokens. The answer prompt is `answer-v1` (`src/prompts/answer.prompt.ts`) around the product's memory rendering; the selected-entry rendering adds the product's sentence that only some entries are shown.

## 6. Hardware matrix

| tier      | machine                                                                                                 | role                                                        |
| --------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| primary   | Apple silicon Mac, 16 GB (the smallest the app runs Laya on), Ollama + `laya-serve` on the same machine | all confirmatory runs, latency claims                       |
| secondary | Apple silicon Mac, 32 GB or more                                                                        | repeat H3 with `qwen3:8b`                                   |
| secondary | Linux x86, CPU only, 16 GB                                                                              | latency floor; Laya docs claim 0.2 to 1.5 s per pass on CPU |
| optional  | Linux with an NVIDIA GPU                                                                                | upper bound                                                 |

Latency is compared only within one machine. Each run records CPU, core count, memory, OS, Ollama version, model digests, Laya's `/health`, the reranker's `/health` and the git commit. Conditions run in a different seeded order for every question, so thermal drift and caches affect all conditions alike. Nothing else heavy runs during a latency run; the laptop is on power.

## 7. Analysis

- **Paired design.** Every condition sees the same questions (seeded shuffle; `--limit` takes a prefix, so a larger limit is a superset).
- **Intervals.** 95% percentile bootstrap, 10,000 resamples, resampling whole conversations (LoCoMo: 10 clusters; LongMemEval: one per question), because questions about one conversation are not independent. With 10 clusters LoCoMo intervals are wide by design; that is the honest uncertainty.
- **Accuracy differences.** Paired cluster bootstrap CI of the difference (primary); exact McNemar test on discordant pairs (secondary, assumes independent pairs).
- **Recall differences.** Paired cluster bootstrap CI and bootstrap p-value.
- **Token ratio.** Paired bootstrap CI of mean(selected tokens) / mean(full tokens).
- **Multiple comparisons.** Holm-Bonferroni within each hypothesis family (H1, H2, H4 as defined above); alpha = 0.05.
- **Non-inferiority (H1).** Decided by the CI bound against the 3-point margin, never by a non-significant difference.
- **Judge validation.** Before any accuracy is reported: a blind, condition-mixed sample of 100 answers (`judge-sample`) is hand-labelled by the owner (and ideally a second person), and Cohen's kappa between judge and human must be >= 0.8. If it is lower, the rubric is revised on dev answers (new rubric version), and the check is redone on a fresh sample. Agreement is reported in the paper.

### Sample size and power

- Accuracy (McNemar, two-sided alpha .05, power .8): with 15% discordant pairs, detecting a 5-point difference needs about 470 paired questions; a 3-point difference needs about 1,300. LoCoMo's 1,225 test-split questions are adequate for a 5-point effect and borderline for the 3-point margin; the clustering makes the effective size smaller. LongMemEval-S's 500 questions are adequate for 5 points only.
- Recall differences have much lower variance per pair; LoCoMo's 1,225 and LongMemEval's roughly 400 test questions are ample for 3-point recall differences.
- Runs use all test-split questions. No early stopping, no sequential peeking at confirmatory results.

## 8. Threats to validity

- **Judge bias.** A judge can favor longer or more hedged answers (full memory may produce both). Mitigations: a rubric that ignores length and counts hedging between answers as wrong; condition-blind prompts; kappa check against human labels; a second judge family on a 300-answer subset as a sensitivity check. The judge is a strong model behind an OpenAI-compatible endpoint (a hosted frontier model or a local 30B-plus open model); its exact model id and endpoint kind are recorded. The 1.7B local judge used in the pipeline check is a placeholder only.
- **Contamination of the chat models.** LoCoMo and LongMemEval are public and may be in pretraining data. It affects all conditions alike, but it can raise "no memory" accuracy. Mitigation: report a `recency` (almost no relevant memory) floor; any condition near the full-memory score without the evidence is a red flag.
- **Contamination of Laya.** The Laya model card does not list its training data. Before claiming H2, confirm (and state in the paper) that no LoCoMo, LongMemEval or MSC-derived data was used to train or calibrate the checkpoint, and that `memory-relevance-v1` was not tuned on these sets. If Laya is fine-tuned for memory relevance, that checkpoint is a separate condition, trained only on data outside the test split, and the training data is described.
- **Leakage through design.** The shipped prompt and candidate count were designed on the synthetic set, which is therefore smoke-only. Any change to K, budget, pool or prompts after this commit is tuned on dev only and logged below.
- **Evidence labels.** LoCoMo observations are generated and cite turns imperfectly (coverage reported); LongMemEval marks evidence at turn level for most types only. Recall is a proxy; accuracy is the outcome that matters.
- **Fair baselines.** Embedding model, cross-encoder and pool size were chosen before results: small, CPU-friendly, widely used open models. A stronger reranker could beat Laya; that would be reported, not hidden. Sensitivity runs with `nomic-embed-text` and `cross-encoder/ms-marco-MiniLM-L6-v2` are exploratory.
- **Quantization and runtime.** Ollama's default 4-bit tags; results may not transfer to other quantizations.
- **Rendering asymmetry.** Selected memory carries one extra product sentence ("only the entries that matter are shown..."); the eval offers no recall tool. Both match what a local model sees in the product minus tools.
- **Latency noise.** Single-user, sequential calls, warm models. Concurrency is out of scope.

## 9. What counts as failure

The paper's claim ("Laya makes memory for small local models faster and better") is **not supported**, and should not be written up as such, if any of these holds on the primary configuration:

1. H1 fails: token reduction below 50%, or the accuracy CI crosses -3 points.
2. `hybrid-laya` is significantly worse than `hybrid-ce` or `hybrid-llm` on recall, or not significantly better than `hybrid`.
3. `hybrid-laya` is not faster than `hybrid-llm` end to end, or its fallback rate at the product deadline exceeds 5% on the 16 GB Mac.
4. The judge fails the kappa >= 0.8 check (then no accuracy claim at all).
5. Laya's training data overlaps the test sets.

Partial outcomes are still reportable: e.g. "hybrid candidates fix meaning-only misses (H4) and a cross-encoder is as good as Laya at lower cost" is a useful negative result for the product.

## 10. Deviations

- **Added after the first smoke run (synthetic set, 20 questions).** Laya's answers were almost all `route: "review"` and about 65% abstained, so the `*-laya` conditions selected exactly what their base selected, and 10-30% of calls missed the 1.5 s deadline. Added, all exploratory: the conditions `bm25-laya-prob` and `hybrid-laya-prob` (the same 12 candidates re-ranked by P(needed), route and abstain ignored); the `--decision-deadline-ms` option for their calls (default 1500; the product conditions keep the product's deadline); a "Laya signal" report section (AUC of P(needed) against gold relevance, calibration, route/abstain mix, timeouts at the product deadline); and an exploratory H2 family comparing the `-prob` conditions with `hybrid`, `bm25`, `hybrid-ce` and `hybrid-llm`, Holm-corrected within itself so the pre-registered H2 family is untouched. No change to H1 to H4 as pre-registered. The `export-relevance` command only writes training data; no model is trained.
- **Added after the smoke result with the probability conditions (synthetic set, 20 questions; recall of the shown selection at K = 5: hybrid 0.875, bm25 0.808, hybrid-ce 0.817, hybrid-llm 0.600, bm25-laya-prob 0.792, hybrid-laya-prob 0.817; AUC of P(needed) 0.81 on the BM25 pool and 0.76 on the hybrid pool).** The probability carries signal, but re-ranking by it alone throws the base ranking away and did not beat the base. So, after seeing that result, the fusion conditions `bm25-laya-fuse` and `hybrid-laya-fuse` were added, exploratory like the `-prob` ones. The fusion is fixed here, once, and was not tuned on any evaluation question: reciprocal rank fusion with the same constant as `hybrid` (k = 60) of the base rank (position in the 12-entry pool) and the rank by P(needed), equal weights, ties broken by the base order. An entry Laya gave no answer for takes its base rank in both lists, and a failed call (no answers) leaves exactly the base order. They reuse the `-prob` call path and its `--decision-deadline-ms`. They join the exploratory `h2prob` family (each against its base, `hybrid-ce` and `hybrid-llm`; the family grows from 6 to 12 comparisons and stays Holm-corrected within itself, so the pre-registered H2 family is untouched) and the "Laya signal" section. No weighted or fitted variant is run: fitting weights would need the train split of `export-relevance` (a conversation-level split) and an evaluation on held-out conversations only, which is more than this study needs, so any tuned variant is left to future work and would have to be reported as such. The "Laya signal" section also reports, per condition, the AUC of the base ranking on the same pool and the out-of-fold AUC of a logistic combination of the two (fitted leaving one conversation out) as a diagnostic of whether Laya adds information beyond the base; it is not a selector. Also, a staged run's `config.json` now keeps the server health seen by earlier invocations, and an answers-only or judge-only invocation no longer needs the retrieval servers. The LoCoMo run uses `main.sh` (all 1,225 test-split questions, which exceeds the roughly 470 needed for a 5-point accuracy difference) and `--decision-deadline-ms 10000` for the `-prob` and `-fuse` calls; no change to H1 to H4.
