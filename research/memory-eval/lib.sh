#!/usr/bin/env bash
# Shared helpers of smoke.sh and main.sh: memory-safe staging on a Mac. Sourced, never run.
#
# The caller sets these before calling anything here:
#   root here logs state mem_log min_free_mb ollama_url chat_model embed_model run_dir
#   need_start_mb min_total_gb small num_ctx decision_deadline_ms cli dataset
#   dataset_args (extra runner arguments such as "--split test"), batch_size max_length
# and calls lib_begin, preflight, check_tools, start_watchdog, start_ollama, prepare_models in that order.
# Needs bash 3.2 (the macOS default): no associative arrays, mapfile or ${var,,}.
# shellcheck disable=SC2154  # the variables above come from the sourcing script

step() { printf '\n==> %s\n' "$*"; }
note() { printf '%s\n' "$*"; }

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

fail() {
  if [[ -f "$state/abort" ]]; then
    printf '\nSTOPPED BY MEMORY WATCHDOG: %s\n' "$(cat "$state/abort")" >&2
    printf 'Memory log: %s\n' "$mem_log" >&2
  else
    printf '\nERROR: %s\n' "$*" >&2
  fi
  exit 1
}

# Create the log and state directories, reset the state, and install the cleanup traps.
lib_begin() {
  mkdir -p "$logs" "$state"
  : >"$state/pids"
  rm -f "$state/abort" "$state/stage"
  echo "preflight" >"$state/stage"
  trap cleanup EXIT
  trap 'echo; echo "Interrupted; stopping everything." >&2; exit 130' INT
  trap 'echo "Terminated; stopping everything." >&2; exit 143' TERM
}

# Refuses to start when the machine cannot take the run. Sets total_gb.
preflight() {
  local total avail busy loaded
  step "Preflight (nothing heavy is started until this passes)"
  if ! command -v sysctl >/dev/null || ! command -v vm_stat >/dev/null; then fail "This script needs macOS (sysctl and vm_stat)."; fi
  total=$(total_bytes)
  total_gb=$((total / 1073741824))
  avail=$(avail_mb)
  [[ -n "$avail" ]] || fail "Could not read memory from vm_stat."
  note "Total RAM: ${total_gb} GB"
  note "Available (free + inactive + speculative): about ${avail} MB"

  if [[ $total -lt $((16 * 1073741824)) && $small -eq 0 ]]; then
    fail "This Mac has ${total_gb} GB of RAM; the full run needs 16 GB. Rerun with --small to use the smallest models, or run it on a bigger machine."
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
}

# --fresh: move the old run directory aside (nothing is deleted), then create it.
fresh_run_dir() { # <fresh 0|1>
  if [[ $1 -eq 1 && -d "$run_dir" ]]; then
    local aside
    aside="$run_dir.old-$(date '+%Y%m%d-%H%M%S')"
    mv "$run_dir" "$aside"
    echo "--fresh: moved the old run to $aside"
  fi
  mkdir -p "$run_dir"
}

# check_tools <needs_python 0|1>: sets $python.
check_tools() {
  step "Checking tools"
  command -v pnpm >/dev/null || fail "pnpm is missing. Install it with: npm install -g pnpm"
  command -v ollama >/dev/null || fail "Ollama is missing. Install it from ollama.com, then rerun."
  python=""
  if [[ $1 -eq 1 ]]; then
    local candidate
    for candidate in python3.13 python3.12 python3.11 python3.10; do
      if command -v "$candidate" >/dev/null; then python="$candidate"; break; fi
    done
    [[ -n "$python" ]] || fail "Python 3.10 or newer is missing. Install it with: brew install python@3.12"
    echo "Using $python"
  fi
  cd "$root" || exit 1
}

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

# start_watchdog <script name>
start_watchdog() {
  : >>"$mem_log"
  printf '%s ---- %s start (small=%s, total=%sGB) ----\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$1" "$small" "$total_gb" >>"$mem_log"
  watchdog &
  watchdog_pid=$!
}

start_ollama() {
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
}

# prepare_models: repo dependencies, models, and the Python venv when $python is set.
prepare_models() {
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
}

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
# $dataset_args and $extra_run_args (set by the caller; plain words) are added to the command.
run_stage() {
  local label="$1" conds="$2" url="${3:-}" log
  local rp tp rc=0
  log="$logs/stage-$label.log"
  : >"$log"
  tail -n +1 -f "$log" &
  tp=$!
  track "$tp"
  # shellcheck disable=SC2086  # dataset_args and extra_run_args are words on purpose
  if [[ -n "$url" ]]; then
    pnpm exec tsx "$cli" run --dataset "$dataset" $dataset_args ${extra_run_args:-} --conditions "$conds" --model "$chat_model" \
      --num-ctx "$num_ctx" --decision-deadline-ms "$decision_deadline_ms" --reranker-url "$url" --run "$run_id" >"$log" 2>&1 &
  else
    pnpm exec tsx "$cli" run --dataset "$dataset" $dataset_args ${extra_run_args:-} --conditions "$conds" --model "$chat_model" \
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

# start_reranker / start_laya: start the one server, wait until healthy, set $server_pid.
start_reranker() {
  OMP_NUM_THREADS="$threads" MKL_NUM_THREADS="$threads" PYTORCH_MPS_HIGH_WATERMARK_RATIO=0.5 PYTORCH_MPS_LOW_WATERMARK_RATIO=0.4 \
    "$here/.venv/bin/python" "$here/serve/rerank_server.py" --port 8124 --device cpu \
    --batch-size "$batch_size" --max-length "$max_length" >"$logs/reranker.log" 2>&1 &
  server_pid=$!
  track "$server_pid"
  wait_health reranker 8124 "$server_pid"
}

start_laya() {
  OMP_NUM_THREADS="$threads" MKL_NUM_THREADS="$threads" PYTORCH_MPS_HIGH_WATERMARK_RATIO=0.5 PYTORCH_MPS_LOW_WATERMARK_RATIO=0.4 \
    LAYA_HOST=127.0.0.1 LAYA_PORT=8123 LAYA_VEGA_DEFAULT=1 "$here/.venv/bin/laya-serve" >"$logs/laya.log" 2>&1 &
  server_pid=$!
  track "$server_pid"
  wait_health laya 8123 "$server_pid"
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
