#!/usr/bin/env bash
# Memory-safe, resumable LoCoMo run for the memory study on a Mac (the confirmatory retrieval run
# of PLAN.md). Run from anywhere:
#   bash research/memory-eval/main.sh [--dry-run] [--stages A,B,C,D] [--answers] [--limit N] [--small] [--with-laya] [--fresh] [--run ID] [--help]
#
# Same safety as smoke.sh (they share lib.sh): preflight, one heavy server at a time, Ollama models
# unloaded between stages, a watchdog that kills everything under about 1.5 GB free, a memory log in
# runs/main-logs/memory.log, resume state, rows fsynced one by one. Rerunning resumes.
#
# Questions: LoCoMo observations, --split test, seed 1, no adversarial questions: 1,225 questions
# (PLAN.md section 7 needs about 470 to detect a 5-point accuracy difference; --limit N takes the
# first N of the seeded order, so a larger N later is a superset). Downloads LoCoMo if it is missing.
#
#   Stage A  Ollama only: full recency bm25 embed hybrid hybrid-llm shipped
#   Stage B  reranker only: hybrid-ce
#   Stage C  Laya only: bm25-laya bm25-laya-prob bm25-laya-fuse hybrid-laya hybrid-laya-prob hybrid-laya-fuse shipped-laya
#   Stage D  answers (only with --answers or --stages ...D): Ollama only, the PLAN's nine conditions,
#            from the selections stages A to C stored; run those first
#
# Options:
#   --dry-run     print the plan (stages, conditions, servers, estimated runtime) and exit; touches nothing
#   --stages L    comma list of stages to run, default A,B,C (plus D with --answers); e.g. --stages A,C
#   --answers     add stage D, the answer stage (chat model qwen3:1.7b), and print its time estimate
#   --limit N     the first N questions of the seeded test split instead of all (documented subsample)
#   --model M     Ollama chat model (default qwen3:1.7b; hybrid-llm and the answers use it)
#   --run ID      run id (default locomo-main, or locomo-main-small with --small)
#   --small       qwen3:0.6b, num_ctx 4096, batch-size 4 reranker; skips B and C unless --with-laya
#   --with-laya   with --small, also run stages B and C
#   --fresh       start over: move the old run aside (runs/<run>.old-<timestamp>, nothing is deleted)
#   Environment: MAIN_MIN_FREE_MB (default 1500) is the watchdog's kill threshold.
#                MAIN_DECISION_DEADLINE_MS (default 10000) is the deadline of the -prob and -fuse
#                conditions' Laya calls (quality without timeouts); the product conditions keep 1500.
# Needs bash 3.2 (the macOS default): no associative arrays, mapfile or ${var,,}.
# shellcheck disable=SC2034,SC2154  # settings are read by lib.sh; server_pid and total_gb are set there
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/research/memory-eval"
logs="$here/runs/main-logs"
state="$logs/.state"
mem_log="$logs/memory.log"
min_free_mb="${MAIN_MIN_FREE_MB:-1500}"
decision_deadline_ms="${MAIN_DECISION_DEADLINE_MS:-10000}"
ollama_url="http://127.0.0.1:11434"
cli="research/memory-eval/src/cli.ts"
dataset="locomo"
test_questions=1225   # LoCoMo observations, split test, no adversarial (checked against locomo10.json)
min_questions=470     # PLAN.md section 7: 5-point accuracy difference, 80% power, 15% discordant pairs

a_conds="full,recency,bm25,embed,hybrid,hybrid-llm,shipped"
b_conds="hybrid-ce"
c_conds="bm25-laya,bm25-laya-prob,bm25-laya-fuse,hybrid-laya,hybrid-laya-prob,hybrid-laya-fuse,shipped-laya"
d_conds="full,bm25,hybrid,hybrid-ce,hybrid-llm,bm25-laya,hybrid-laya,shipped,shipped-laya"
# Seconds per question per condition, from the smoke run: Laya 1.35, reranker 0.35, chat-model
# selector 0.8, every other selector under 0.05 (counted as 0.05). Stage C is 5 Laya call-sets: a
# -prob/-fuse pair of one family shares one call (decision-cache.jsonl), so 5 x 1.35 = 6.75.
a_secs="1.1"; b_secs="0.35"; c_secs="6.75"
# Answers are a planning guess scaled from README.md's time table (not measured): full memory about
# 10 s (cold prompt plus the warm repeat), each of the 8 selected-memory answers about 2 s.
d_secs="26"

small=0
with_laya=0
fresh=0
dry_run=0
answers=0
stages=""
limit=""
model=""
run_arg=""
want_value() { [[ $# -ge 2 ]] || { echo "Option $1 needs a value (try --help)" >&2; exit 2; }; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --small) small=1 ;;
    --with-laya) with_laya=1 ;;
    --fresh) fresh=1 ;;
    --dry-run) dry_run=1 ;;
    --answers) answers=1 ;;
    --stages) want_value "$@"; stages="$2"; shift ;;
    --limit) want_value "$@"; limit="$2"; shift ;;
    --model) want_value "$@"; model="$2"; shift ;;
    --run) want_value "$@"; run_arg="$2"; shift ;;
    -h | --help) sed -n '2,33p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
  shift
done

if [[ -n "$limit" && ! "$limit" =~ ^[1-9][0-9]*$ ]]; then echo "--limit needs a positive whole number" >&2; exit 2; fi
if [[ $small -eq 1 ]]; then
  chat_model="qwen3:0.6b"; num_ctx=4096; run_id="locomo-main-small"; batch_size=4; max_length=256
  need_start_mb=2000; min_total_gb=8
else
  chat_model="qwen3:1.7b"; num_ctx=16384; run_id="locomo-main"; batch_size=8; max_length=384
  need_start_mb=3000; min_total_gb=16
fi
[[ -z "$model" ]] || chat_model="$model"
[[ -z "$run_arg" ]] || run_id="$run_arg"
embed_model="qwen3-embedding:0.6b"

# Stages to run: the default list, or --stages; --small without --with-laya drops B and C.
if [[ -z "$stages" ]]; then
  stages="A,B,C"
  [[ $answers -eq 0 ]] || stages="$stages,D"
elif [[ $answers -eq 1 ]]; then
  stages="$stages,D"
fi
stages="$(printf '%s' "$stages" | tr '[:lower:]' '[:upper:]' | tr -d ' ')"
for s in $(printf '%s' "$stages" | tr ',' ' '); do
  case "$s" in A | B | C | D) ;; *) echo "Unknown stage: $s (stages are A, B, C, D)" >&2; exit 2 ;; esac
done
has_stage() { case ",$stages," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }
if [[ $small -eq 1 && $with_laya -eq 0 ]]; then
  stages="$(printf '%s' ",$stages," | sed -e 's/,B,/,/g' -e 's/,C,/,/g' -e 's/^,//' -e 's/,$//')"
fi
[[ -n "$stages" ]] || { echo "No stages left to run (--small skips B and C unless --with-laya)." >&2; exit 2; }

questions="${limit:-$test_questions}"
[[ "$questions" -le "$test_questions" ]] || questions="$test_questions"
dataset_args="--split test --seed 1"
[[ -z "$limit" ]] || dataset_args="$dataset_args --limit $limit"

run_dir="$here/runs/$run_id"
stage_file="$run_dir/main-stages"

# --- the plan --------------------------------------------------------------------------------------

# est <seconds per question per stage> -> "3h 20m" style, scaled by the number of questions
est() { awk -v s="$1" -v n="$questions" 'BEGIN { t = s * n; if (t >= 3600) printf "%dh %02dm", t / 3600, (t % 3600) / 60; else printf "%dm", (t + 59) / 60 }'; }
est_secs() { awk -v s="$1" -v n="$questions" 'BEGIN { printf "%d", s * n }'; }

print_plan() {
  local total=0 secs
  echo "LoCoMo main run: run id $run_id, chat model $chat_model, num_ctx $num_ctx"
  echo "Questions: $questions (LoCoMo observations, split test, seed 1, no adversarial; the full split has $test_questions)"
  if [[ "$questions" -lt "$min_questions" ]]; then
    echo "WARNING: $questions is below the $min_questions the plan needs for a 5-point accuracy difference; every result is exploratory."
  fi
  echo "Data: LoCoMo is downloaded (sha256-checked) if it is missing."
  echo "Decision deadline for -prob and -fuse calls: ${decision_deadline_ms} ms (product conditions keep 1500)"
  echo "Stages to run: $stages"
  if has_stage A; then
    secs="$(est_secs "$a_secs")"; total=$((total + secs + 120))
    echo "  A  Ollama only   $a_conds"
    echo "     estimate about $(est "$a_secs") plus about 2 min to embed the corpus once"
  fi
  if has_stage B; then
    secs="$(est_secs "$b_secs")"; total=$((total + secs + 120))
    echo "  B  reranker only   $b_conds"
    echo "     estimate about $(est "$b_secs") plus about 2 min server start"
  fi
  if has_stage C; then
    secs="$(est_secs "$c_secs")"; total=$((total + secs + 180))
    echo "  C  Laya only   $c_conds"
    echo "     estimate about $(est "$c_secs") (5 call-sets x 1.35 s per question: each -prob/-fuse pair shares one call) plus about 3 min server start"
  fi
  if has_stage D; then
    secs="$(est_secs "$d_secs")"; total=$((total + secs))
    echo "  D  answers, Ollama only   $d_conds"
    echo "     estimate about $(est "$d_secs") (planning guess, not measured; resumes, so it can run overnight)"
    if ! has_stage A || ! has_stage B || ! has_stage C; then
      echo "     NOTE: D answers only the selections already stored; a condition whose stage has not finished is skipped, and a later run adds it."
    fi
  fi
  echo "Total estimate: about $(awk -v t="$total" 'BEGIN { printf "%dh %02dm", t / 3600, (t % 3600) / 60 }') on a 16 GB M-series Mac"
}

if [[ $dry_run -eq 1 ]]; then
  print_plan
  if [[ -f "$here/data/raw/locomo10.json" ]]; then echo "LoCoMo: present"; else echo "LoCoMo: missing, a real run downloads it"; fi
  echo "Dry run: nothing was started or written."
  exit 0
fi

# shellcheck source=lib.sh
source "$here/lib.sh"
lib_begin

run_ce=0; run_laya=0
has_stage B && run_ce=1
has_stage C && run_laya=1

preflight
print_plan
if [[ $small -eq 1 ]]; then note "Mode: --small ($chat_model, num_ctx $num_ctx)"; fi
fresh_run_dir "$fresh"
check_tools $((run_ce || run_laya))
start_watchdog main.sh
start_ollama
prepare_models

step "LoCoMo data (downloaded once, sha256-checked)"
pnpm exec tsx "$cli" download --dataset locomo

# --- stages ----------------------------------------------------------------------------------------

# A stage is finished only for the conditions it ran, so new conditions rerun it (finished rows are skipped).
a_key="A:$a_conds"; c_key="C:$c_conds"; d_key="D:$d_conds"
if [[ -f "$stage_file" || "$(rows_done)" -gt 0 ]]; then echo "Resuming ($(rows_done) retrieval rows already done)"; fi

if has_stage A; then
  step "Stage A: Ollama only ($a_conds), $chat_model at num_ctx $num_ctx"
  set_stage "A-ollama"
  if stage_done "$a_key"; then echo "Stage A already finished; skipping."; else
    run_stage A "$a_conds"
    mark_done "$a_key"
    unload_ollama
  fi
fi

if has_stage B; then
  if stage_done B; then echo "Stage B already finished; skipping."; else
    step "Stage B: reranker only (hybrid-ce), cpu, batch $batch_size, max length $max_length"
    set_stage "B-reranker"
    unload_ollama
    start_reranker
    run_stage B "$b_conds" "http://127.0.0.1:8124"
    mark_done B
    stop_server "$server_pid"
    unload_ollama
  fi
fi

if has_stage C; then
  if stage_done "$c_key"; then echo "Stage C already finished; skipping."; else
    step "Stage C: Laya only ($c_conds), -prob and -fuse deadline ${decision_deadline_ms} ms"
    set_stage "C-laya"
    unload_ollama
    start_laya
    run_stage C "$c_conds"
    mark_done "$c_key"
    stop_server "$server_pid"
    unload_ollama
  fi
fi

if has_stage D; then
  if stage_done "$d_key"; then echo "Stage D already finished; skipping."; else
    step "Stage D: answers ($d_conds) with $chat_model, from the stored selections"
    set_stage "D-answers"
    unload_ollama
    extra_run_args="--stages answer"
    run_stage D "$d_conds"
    extra_run_args=""
    mark_done "$d_key"
    unload_ollama
  fi
fi

set_stage "done"
step "Done"
echo "Run: research/memory-eval/runs/$run_id   Logs: $logs   Memory log: $mem_log"
echo "Report: pnpm exec tsx $cli analyze --run $run_id   (writes runs/$run_id/report.md)"
has_stage D || echo "Answers were not run; add them with: bash research/memory-eval/main.sh --stages D (or --answers)"
echo "The judge stage needs an external endpoint and is not part of this script; see README.md, step 3."
echo "Memory: ${total_gb} GB, chip: $(sysctl -n machdep.cpu.brand_string 2>/dev/null || uname -m)"
