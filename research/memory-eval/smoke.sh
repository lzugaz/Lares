#!/usr/bin/env bash
# Memory-safe setup and smoke test for the memory study on a Mac. Run from anywhere:
#   bash research/memory-eval/smoke.sh [--small] [--with-laya] [--help]
#
# Runs the 2-minute smoke test on the synthetic set in three stages, ONE heavy server at a time, and
# unloads Ollama's models between stages (an earlier all-at-once version exhausted unified memory and
# froze a 16 GB Mac). Refuses to start if the machine cannot take it, logs memory every 5 s to
# runs/smoke-logs/memory.log, and kills everything if free memory falls under about 1.5 GB.
# Safe to rerun: finished downloads and rows are skipped.
#
#   Stage A  Ollama only: full recency bm25 embed hybrid hybrid-llm shipped
#   Stage B  reranker only: hybrid-ce
#   Stage C  Laya only: bm25-laya bm25-laya-prob bm25-laya-fuse hybrid-laya hybrid-laya-prob hybrid-laya-fuse shipped-laya
#            (a stage finished with an older list of conditions runs again, and only adds the missing rows)
#
# Options:
#   --small       qwen3:0.6b chat model, num_ctx 4096, batch-size 4 reranker; skips B and C unless --with-laya
#   --with-laya   with --small, also run stages B and C (no effect without --small: they always run)
#   --fresh       start over: move the old run aside (runs/<run>.old-<timestamp>, nothing is deleted)
#   A rerun resumes: finished stages are skipped, finished rows are never redone, rows are fsynced one by one.
#   Environment: SMOKE_MIN_FREE_MB (default 1500) is the watchdog's kill threshold.
#                SMOKE_DECISION_DEADLINE_MS (default 1500, the product's) is the deadline of the -prob
#                conditions' Laya calls; 10000 shows quality without timeouts. The product conditions keep 1500.
# Shared helpers (preflight, watchdog, servers, resume state) live in lib.sh, which main.sh also uses.
# Needs bash 3.2 (the macOS default): no associative arrays, mapfile or ${var,,}.
# shellcheck disable=SC2034,SC2154  # settings are read by lib.sh; server_pid and total_gb are set there
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/research/memory-eval"
logs="$here/runs/smoke-logs"
state="$logs/.state"
mem_log="$logs/memory.log"
min_free_mb="${SMOKE_MIN_FREE_MB:-1500}"
decision_deadline_ms="${SMOKE_DECISION_DEADLINE_MS:-1500}"
laya_conds="bm25-laya,bm25-laya-prob,bm25-laya-fuse,hybrid-laya,hybrid-laya-prob,hybrid-laya-fuse,shipped-laya"
ollama_url="http://127.0.0.1:11434"
cli="research/memory-eval/src/cli.ts"
dataset="synthetic"
dataset_args=""

small=0
with_laya=0
fresh=0
for arg in "$@"; do
  case "$arg" in
    --small) small=1 ;;
    --with-laya) with_laya=1 ;;
    --fresh) fresh=1 ;;
    -h | --help) sed -n '2,24p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

if [[ $small -eq 1 ]]; then
  chat_model="qwen3:0.6b"; num_ctx=4096; run_id="smoke-small"; batch_size=4; max_length=256
  need_start_mb=2000; min_total_gb=8
  run_ce=$with_laya; run_laya=$with_laya
else
  chat_model="qwen3:1.7b"; num_ctx=8192; run_id="smoke-safe"; batch_size=8; max_length=384
  need_start_mb=3000; min_total_gb=16
  run_ce=1; run_laya=1
fi
embed_model="qwen3-embedding:0.6b"

run_dir="$here/runs/$run_id"
stage_file="$run_dir/smoke-stages"

# shellcheck source=lib.sh
source "$here/lib.sh"
lib_begin

preflight
if [[ $small -eq 1 ]]; then note "Mode: --small ($chat_model, num_ctx $num_ctx, reranker/Laya stages: $([[ $with_laya -eq 1 ]] && echo on || echo skipped))"; fi
fresh_run_dir "$fresh"
check_tools $((run_ce || run_laya))
start_watchdog smoke.sh
start_ollama
prepare_models

# --- stages ----------------------------------------------------------------------------------------

# Stage C is finished only for the conditions it ran, so new conditions rerun it (finished rows are skipped).
c_key="C:$laya_conds"
# Run one stage unless a previous run finished it.
first_pending=""
for s in A B C; do
  case "$s" in B) [[ $run_ce -eq 1 ]] || continue ;; C) [[ $run_laya -eq 1 ]] || continue ;; esac
  key="$s"; [[ "$s" == C ]] && key="$c_key"
  if ! stage_done "$key"; then first_pending="$s"; break; fi
done
if [[ -z "$first_pending" ]]; then
  echo "All stages already finished in $run_dir. Use --fresh to start over."
elif [[ -f "$stage_file" || "$(rows_done)" -gt 0 ]]; then
  echo "Resuming at stage $first_pending ($(rows_done) rows already done)"
fi

step "Stage A: Ollama only (full recency bm25 embed hybrid hybrid-llm shipped), $chat_model at num_ctx $num_ctx"
set_stage "A-ollama"
if stage_done A; then echo "Stage A already finished; skipping."; else
  run_stage A "full,recency,bm25,embed,hybrid,hybrid-llm,shipped"
  mark_done A
  unload_ollama
fi

if [[ $run_ce -eq 1 ]] && stage_done B; then echo "Stage B already finished; skipping."
elif [[ $run_ce -eq 1 ]]; then
  step "Stage B: reranker only (hybrid-ce), cpu, batch $batch_size, max length $max_length"
  set_stage "B-reranker"
  unload_ollama
  start_reranker
  run_stage B "hybrid-ce" "http://127.0.0.1:8124"
  mark_done B
  stop_server "$server_pid"
  unload_ollama
fi

if [[ $run_laya -eq 1 ]] && stage_done "$c_key"; then echo "Stage C already finished; skipping."
elif [[ $run_laya -eq 1 ]]; then
  step "Stage C: Laya only ($laya_conds), -prob and -fuse deadline ${decision_deadline_ms} ms"
  set_stage "C-laya"
  unload_ollama
  start_laya
  run_stage C "$laya_conds"
  mark_done "$c_key"
  stop_server "$server_pid"
  unload_ollama
fi

set_stage "done"
step "Done"
[[ $run_ce -eq 1 && $run_laya -eq 1 ]] || echo "Stages B and C (reranker, Laya) were skipped (--small). Rerun with --small --with-laya to include them."
echo "Run: research/memory-eval/runs/$run_id   Logs: $logs   Memory log: $mem_log"
echo "Memory: ${total_gb} GB, chip: $(sysctl -n machdep.cpu.brand_string 2>/dev/null || uname -m)"
echo "Send the stage logs above (or $logs/stage-*.log and $mem_log) back."
