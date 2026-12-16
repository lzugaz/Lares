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
#   Stage C  Laya only: bm25-laya bm25-laya-prob hybrid-laya hybrid-laya-prob shipped-laya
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
# Needs bash 3.2 (the macOS default): no associative arrays, mapfile or ${var,,}.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/research/memory-eval"
logs="$here/runs/smoke-logs"
state="$logs/.state"
mem_log="$logs/memory.log"
min_free_mb="${SMOKE_MIN_FREE_MB:-1500}"
decision_deadline_ms="${SMOKE_DECISION_DEADLINE_MS:-1500}"
laya_conds="bm25-laya,bm25-laya-prob,hybrid-laya,hybrid-laya-prob,shipped-laya"
ollama_url="http://127.0.0.1:11434"
cli="research/memory-eval/src/cli.ts"

small=0
with_laya=0
fresh=0
for arg in "$@"; do
  case "$arg" in
    --small) small=1 ;;
    --with-laya) with_laya=1 ;;
    --fresh) fresh=1 ;;
    -h | --help) sed -n '2,28p' "$0"; exit 0 ;;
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
mkdir -p "$logs" "$state"
: >"$state/pids"
rm -f "$state/abort" "$state/stage"
echo "preflight" >"$state/stage"

step() { printf '\n==> %s\n' "$*"; }
note() { printf '%s\n' "$*"; }

# --- helpers ---------------------------------------------------------------------------------------

total_bytes() { sysctl -n hw.memsize 2>/dev/null || echo 0; }

# Estimated available memory in MB: (free + inactive + speculative pages) x page size. Empty if vm_stat is missing.
avail_mb() {
  vm_stat 2>/dev/null | awk '
    /page size of/ { if (match($0, /[0-9]+ bytes/)) ps = substr($0, RSTART, RLENGTH - 6) + 0 }
    /^Pages (free|inactive|speculative):/ { v = $NF; gsub(/[^0-9]/, "", v); n += v }
    END { if (ps > 0) printf "%d", n * ps / 1048576 }'
}

# All descendants of a pid, deepest first.
descendants() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do
    descendants "$child"
    echo "$child"
  done
}

kill_tree() {
  local pids p
  pids="$(descendants "$1") $1"
  # shellcheck disable=SC2086
  kill -TERM $pids 2>/dev/null || true
  sleep 1
  for p in $pids; do kill -0 "$p" 2>/dev/null && kill -KILL "$p" 2>/dev/null || true; done
}

track() { echo "$1" >>"$state/pids"; }
untrack() { grep -vx "$1" "$state/pids" >"$state/pids.new" 2>/dev/null || true; mv "$state/pids.new" "$state/pids"; }
set_stage() { echo "$1" >"$state/stage"; }

# Ask Ollama to drop every loaded model now (keep_alive 0), then wait until none are left.
unload_ollama() {
  local m
  curl -sf "$ollama_url/api/version" >/dev/null 2>&1 || return 0
  for m in "$chat_model" "$embed_model" $(ollama ps 2>/dev/null | awk 'NR > 1 { print $1 }'); do
    curl -s -m 10 "$ollama_url/api/generate" -d "{\"model\":\"$m\",\"keep_alive\":0}" >/dev/null 2>&1 || true
    ollama stop "$m" >/dev/null 2>&1 || true
  done
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [[ -z "$(ollama ps 2>/dev/null | awk 'NR > 1 { print $1 }')" ]] && return 0
    sleep 1
  done
}

watchdog_pid=""
ollama_pid=""
cleaning=0
cleanup() {
  [[ $cleaning -eq 1 ]] && return
  cleaning=1
  trap '' INT TERM
  local p
  [[ -n "$watchdog_pid" ]] && kill "$watchdog_pid" 2>/dev/null || true
  if [[ -f "$state/pids" ]]; then
    while read -r p; do [[ -n "$p" ]] && kill_tree "$p"; done <"$state/pids"
  fi
  unload_ollama
  [[ -n "$ollama_pid" ]] && kill_tree "$ollama_pid"
  return 0
}
trap cleanup EXIT
trap 'echo; echo "Interrupted; stopping everything." >&2; exit 130' INT
trap 'echo "Terminated; stopping everything." >&2; exit 143' TERM

fail() {
  if [[ -f "$state/abort" ]]; then
    printf '\nSTOPPED BY MEMORY WATCHDOG: %s\n' "$(cat "$state/abort")" >&2
    printf 'Memory log: %s\n' "$mem_log" >&2
  else
    printf '\nERROR: %s\n' "$*" >&2
  fi
  exit 1
}

# --- preflight -------------------------------------------------------------------------------------

step "Preflight (nothing heavy is started until this passes)"
if ! command -v sysctl >/dev/null || ! command -v vm_stat >/dev/null; then fail "This script needs macOS (sysctl and vm_stat)."; fi
total=$(total_bytes)
total_gb=$((total / 1073741824))
avail=$(avail_mb)
[[ -n "$avail" ]] || fail "Could not read memory from vm_stat."
note "Total RAM: ${total_gb} GB"
note "Available (free + inactive + speculative): about ${avail} MB"
if [[ $small -eq 1 ]]; then note "Mode: --small ($chat_model, num_ctx $num_ctx, reranker/Laya stages: $([[ $with_laya -eq 1 ]] && echo on || echo skipped))"; fi

if [[ $total -lt $((16 * 1073741824)) && $small -eq 0 ]]; then
  fail "This Mac has ${total_gb} GB of RAM; the full smoke test needs 16 GB. Rerun with --small to use the smallest models, or run it on a bigger machine."
fi
[[ $total -ge $((min_total_gb * 1073741824)) ]] || fail "This Mac has ${total_gb} GB of RAM; even --small needs at least ${min_total_gb} GB."

busy=""
pgrep -x Lares >/dev/null 2>&1 && busy="$busy
  - the Lares app (it runs its own VMs and models)"
pgrep -x "LM Studio" >/dev/null 2>&1 && busy="$busy
  - LM Studio"
pgrep -f "com.apple.Virtualization.VirtualMachine" >/dev/null 2>&1 && busy="$busy
  - a virtual machine"
pgrep -f "ollama runner" >/dev/null 2>&1 && busy="$busy
  - an Ollama model runner (a model is loaded: see 'ollama ps')"
pgrep -f "laya-serve|rerank_server.py" >/dev/null 2>&1 && busy="$busy
  - a leftover laya-serve or reranker from an earlier run"
if curl -sf "$ollama_url/api/version" >/dev/null 2>&1; then
  loaded="$(ollama ps 2>/dev/null | awk 'NR > 1 { print $1 }' | tr '\n' ' ')"
  [[ -n "$loaded" ]] && busy="$busy
  - Ollama has models loaded: $loaded (run: ollama stop <model>)"
fi
if [[ -n "$busy" ]]; then
  printf 'WARNING: heavy processes are running:%s\n' "$busy" >&2
  fail "Quit them (Lares app, other model servers, VMs) and rerun this script."
fi
if [[ "$avail" -lt "$need_start_mb" ]]; then
  fail "Only about ${avail} MB is available and this mode wants at least ${need_start_mb} MB. Quit other apps (browsers, Docker, the Lares app) and rerun."
fi

if [[ $fresh -eq 1 && -d "$run_dir" ]]; then
  aside="$run_dir.old-$(date '+%Y%m%d-%H%M%S')"
  mv "$run_dir" "$aside"
  echo "--fresh: moved the old run to $aside"
fi
mkdir -p "$run_dir"

step "Checking tools"
command -v pnpm >/dev/null || fail "pnpm is missing. Install it with: npm install -g pnpm"
command -v ollama >/dev/null || fail "Ollama is missing. Install it from ollama.com, then rerun."
python=""
if [[ $run_ce -eq 1 || $run_laya -eq 1 ]]; then
  for candidate in python3.13 python3.12 python3.11 python3.10; do
    if command -v "$candidate" >/dev/null; then python="$candidate"; break; fi
  done
  [[ -n "$python" ]] || fail "Python 3.10 or newer is missing. Install it with: brew install python@3.12"
  echo "Using $python"
fi
cd "$root"

# --- watchdog --------------------------------------------------------------------------------------

top3() {
  ps -Ao rss=,comm= 2>/dev/null | sort -rn | head -3 | awk '
    { r = $1; $1 = ""; sub(/^ +/, ""); k = split($0, a, "/"); printf "%s%s:%dMB", (NR > 1 ? "," : ""), a[k], r / 1024 }' || true
}

watchdog() {
  local a pressure stage p
  while true; do
    a="$(avail_mb)"
    pressure="$(memory_pressure 2>/dev/null | awk '/free percentage/ { print $NF }' || true)"
    stage="$(cat "$state/stage" 2>/dev/null || echo '?')"
    printf '%s stage=%s avail_mb=%s free_pct=%s top=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$stage" "${a:-?}" "${pressure:-?}" "$(top3)" >>"$mem_log"
    if [[ -n "$a" && "$a" -lt "$min_free_mb" ]]; then
      echo "stage $stage: free memory fell to ${a} MB (limit ${min_free_mb} MB); killed the server and the run to keep the Mac responsive" >"$state/abort"
      printf '%s stage=%s KILLED avail_mb=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$stage" "$a" >>"$mem_log"
      while read -r p; do [[ -n "$p" ]] && kill_tree "$p"; done <"$state/pids"
      return 0
    fi
    sleep 5
  done
}

: >>"$mem_log"
printf '%s ---- smoke.sh start (small=%s, total=%sGB) ----\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$small" "$total_gb" >>"$mem_log"
watchdog &
watchdog_pid=$!

# --- Ollama ----------------------------------------------------------------------------------------

step "Starting Ollama (one model at a time, one request at a time)"
if curl -sf "$ollama_url/api/version" >/dev/null 2>&1; then
  note "NOTE: Ollama is already running (probably the Ollama app), so OLLAMA_MAX_LOADED_MODELS=1 and"
  note "OLLAMA_NUM_PARALLEL=1 cannot be applied; they only affect an Ollama this script starts. For the"
  note "safest run, quit the Ollama app (menu bar icon > Quit) and rerun. Models are still unloaded between stages."
else
  OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_NUM_PARALLEL=1 ollama serve >"$logs/ollama.log" 2>&1 &
  ollama_pid=$!
  for _ in $(seq 1 30); do curl -sf "$ollama_url/api/version" >/dev/null 2>&1 && break; sleep 2; done
  curl -sf "$ollama_url/api/version" >/dev/null 2>&1 || fail "Ollama did not start. See $logs/ollama.log"
  note "Started ollama serve (pid $ollama_pid) with OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_NUM_PARALLEL=1"
fi

step "Installing repo dependencies"
pnpm install
pnpm db:generate

step "Pulling models (about 2 GB the first time; pulling loads nothing into memory)"
ollama pull "$chat_model"
ollama pull "$embed_model"

if [[ -n "$python" ]]; then
  step "Setting up Python for the reranker and Laya (about 3 GB the first time)"
  [[ -x "$here/.venv/bin/python" ]] || "$python" -m venv "$here/.venv"
  "$here/.venv/bin/pip" install --quiet --upgrade pip
  "$here/.venv/bin/pip" install --quiet "laya[serve]==0.6.0" sentence-transformers
fi

# --- stages ----------------------------------------------------------------------------------------

ncpu="$(sysctl -n hw.ncpu 2>/dev/null || echo 4)"
threads=$((ncpu / 2)); [[ $threads -lt 1 ]] && threads=1; [[ $threads -gt 4 ]] && threads=4

# wait_health <name> <port> <pid>
wait_health() {
  local name="$1" port="$2" pid="$3" _
  echo "Waiting for $name (first start downloads its weights)..."
  for _ in $(seq 1 180); do
    curl -sf "http://127.0.0.1:$port/health" >/dev/null 2>&1 && break
    kill -0 "$pid" 2>/dev/null || break
    sleep 5
  done
  curl -sf "http://127.0.0.1:$port/health" >/dev/null 2>&1 || fail "$name did not start. See $logs/$name.log"
  echo "$name: $(curl -s "http://127.0.0.1:$port/health")"
}

# run_stage <label> <conditions> [reranker-url]: one runner invocation, resumes into the same run.
run_stage() {
  local label="$1" conds="$2" url="${3:-}" log
  local rp tp rc=0
  log="$logs/stage-$label.log"
  : >"$log"
  tail -n +1 -f "$log" &
  tp=$!
  track "$tp"
  if [[ -n "$url" ]]; then
    pnpm exec tsx "$cli" run --dataset synthetic --conditions "$conds" --model "$chat_model" \
      --num-ctx "$num_ctx" --decision-deadline-ms "$decision_deadline_ms" --reranker-url "$url" --run "$run_id" >"$log" 2>&1 &
  else
    pnpm exec tsx "$cli" run --dataset synthetic --conditions "$conds" --model "$chat_model" \
      --num-ctx "$num_ctx" --decision-deadline-ms "$decision_deadline_ms" --run "$run_id" >"$log" 2>&1 &
  fi
  rp=$!
  track "$rp"
  wait "$rp" || rc=$?
  sleep 1
  kill "$tp" 2>/dev/null || true
  untrack "$tp"; untrack "$rp"
  [[ $rc -eq 0 ]] || fail "Stage $label failed (exit $rc). See $log"
}

stop_server() { # <pid>
  kill_tree "$1"
  untrack "$1"
}

rows_done() { # finished retrieval rows so far in this run
  local f="$run_dir/retrieval.jsonl"
  if [[ -f "$f" ]]; then wc -l <"$f" | tr -d ' '; else echo 0; fi
}
stage_done() { [[ -f "$stage_file" ]] && grep -qx "$1" "$stage_file"; }
mark_done() { # atomic: write a temp file, then mv it into place
  { [[ -f "$stage_file" ]] && cat "$stage_file"; echo "$1"; } >"$stage_file.tmp" || true
  mv "$stage_file.tmp" "$stage_file"
}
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
  OMP_NUM_THREADS="$threads" MKL_NUM_THREADS="$threads" PYTORCH_MPS_HIGH_WATERMARK_RATIO=0.5 PYTORCH_MPS_LOW_WATERMARK_RATIO=0.4 \
    "$here/.venv/bin/python" "$here/serve/rerank_server.py" --port 8124 --device cpu \
    --batch-size "$batch_size" --max-length "$max_length" >"$logs/reranker.log" 2>&1 &
  server_pid=$!
  track "$server_pid"
  wait_health reranker 8124 "$server_pid"
  run_stage B "hybrid-ce" "http://127.0.0.1:8124"
  mark_done B
  stop_server "$server_pid"
  unload_ollama
fi

if [[ $run_laya -eq 1 ]] && stage_done "$c_key"; then echo "Stage C already finished; skipping."
elif [[ $run_laya -eq 1 ]]; then
  step "Stage C: Laya only ($laya_conds), -prob deadline ${decision_deadline_ms} ms"
  set_stage "C-laya"
  unload_ollama
  OMP_NUM_THREADS="$threads" MKL_NUM_THREADS="$threads" PYTORCH_MPS_HIGH_WATERMARK_RATIO=0.5 PYTORCH_MPS_LOW_WATERMARK_RATIO=0.4 \
    LAYA_HOST=127.0.0.1 LAYA_PORT=8123 LAYA_VEGA_DEFAULT=1 "$here/.venv/bin/laya-serve" >"$logs/laya.log" 2>&1 &
  server_pid=$!
  track "$server_pid"
  wait_health laya 8123 "$server_pid"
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
