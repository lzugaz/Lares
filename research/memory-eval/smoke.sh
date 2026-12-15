#!/usr/bin/env bash
# One-step setup and smoke test for the memory study on a Mac. Run from anywhere:
#   bash research/memory-eval/smoke.sh
# Installs what the study needs, starts Laya and the reranker, runs the 2-minute smoke test on the
# synthetic set, then stops the servers. Safe to rerun: finished downloads and rows are skipped.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
here="$root/research/memory-eval"
logs="$here/runs/smoke-logs"
cd "$root"
mkdir -p "$logs"

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

step "Checking tools"
command -v pnpm >/dev/null || fail "pnpm is missing. Install it with: npm install -g pnpm"
command -v ollama >/dev/null || fail "Ollama is missing. Install it from ollama.com, open it, then rerun."
python=""
for candidate in python3.13 python3.12 python3.11 python3.10; do
  if command -v "$candidate" >/dev/null; then python="$candidate"; break; fi
done
[[ -n "$python" ]] || fail "Python 3.10 or newer is missing. Install it with: brew install python@3.12"
echo "Using $python"

step "Starting Ollama if needed"
if ! curl -sf http://127.0.0.1:11434/api/version >/dev/null; then
  open -a Ollama 2>/dev/null || (ollama serve >"$logs/ollama.log" 2>&1 &)
  for _ in $(seq 1 30); do curl -sf http://127.0.0.1:11434/api/version >/dev/null && break; sleep 2; done
fi
curl -sf http://127.0.0.1:11434/api/version >/dev/null || fail "Ollama did not start. Open the Ollama app and rerun."

step "Installing repo dependencies"
pnpm install
pnpm db:generate

step "Pulling models (about 6 GB the first time)"
ollama pull qwen3:4b
ollama pull qwen3:1.7b
ollama pull qwen3-embedding:0.6b

step "Setting up Python for Laya and the reranker (about 3 GB the first time)"
[[ -x "$here/.venv/bin/python" ]] || "$python" -m venv "$here/.venv"
"$here/.venv/bin/pip" install --quiet --upgrade pip
"$here/.venv/bin/pip" install --quiet "laya[serve]==0.6.0" sentence-transformers

step "Downloading the LoCoMo benchmark"
pnpm exec tsx research/memory-eval/src/cli.ts download --dataset locomo

step "Starting Laya and the reranker (logs in $logs)"
LAYA_HOST=127.0.0.1 LAYA_PORT=8123 LAYA_VEGA_DEFAULT=1 "$here/.venv/bin/laya-serve" >"$logs/laya.log" 2>&1 &
laya_pid=$!
"$here/.venv/bin/python" "$here/serve/rerank_server.py" --port 8124 >"$logs/reranker.log" 2>&1 &
reranker_pid=$!
trap 'kill "$laya_pid" "$reranker_pid" 2>/dev/null || true' EXIT
for name in "laya:8123" "reranker:8124"; do
  port="${name#*:}"
  echo "Waiting for ${name%%:*} (first start downloads its weights)..."
  for _ in $(seq 1 180); do curl -sf "http://127.0.0.1:$port/health" >/dev/null && break; sleep 5; done
  curl -sf "http://127.0.0.1:$port/health" >/dev/null || fail "${name%%:*} did not start. See $logs/${name%%:*}.log"
  echo "${name%%:*}: $(curl -s "http://127.0.0.1:$port/health")"
done

step "Running the smoke test"
pnpm exec tsx research/memory-eval/src/cli.ts run --dataset synthetic \
  --conditions full,recency,bm25,embed,hybrid,hybrid-ce,hybrid-llm,bm25-laya,hybrid-laya,shipped,shipped-laya \
  --reranker-url http://127.0.0.1:8124 --run smoke 2>&1 | tee "$logs/smoke.log"

step "Done"
echo "Memory: $(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1073741824 )) GB, chip: $(sysctl -n machdep.cpu.brand_string 2>/dev/null || uname -m)"
echo "Send the output above (or $logs/smoke.log) back."
