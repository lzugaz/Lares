#!/usr/bin/env bash
# The server image's dependency pruning keeps everything that runs. No Docker or network.
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
app="$(mktemp -d)"
trap 'rm -rf "$app"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

pnpm="$app/node_modules/.pnpm"
file() { mkdir -p "$(dirname "$pnpm/$1")" && echo content > "$pnpm/$1"; }
client="@prisma+client@1/node_modules/@prisma/client"
kept=(
  "hono@1/node_modules/hono/index.js"
  "hono@1/node_modules/hono/index.js.map"
  "typescript@7/node_modules/typescript/lib/lib.es5.d.ts"
  "@typescript+typescript-linux-x64@7/node_modules/@typescript/typescript-linux-x64/lib/lib.dom.d.ts"
  "mermaid@11/node_modules/mermaid/dist/mermaid.min.js"
  "$client/runtime/query_compiler_fast_bg.postgresql.mjs"
  "$client/runtime/query_compiler_fast_bg.postgresql.wasm-base64.mjs"
  "$client/runtime/client.js"
)
removed=(
  "hono@1/node_modules/hono/index.d.ts"
  "hono@1/node_modules/hono/index.d.mts"
  "hono@1/node_modules/hono/index.d.ts.map"
  "mermaid@11/node_modules/mermaid/dist/mermaid.min.js.map"
  "@mermaid-js+parser@1/node_modules/@mermaid-js/parser/dist/core.mjs.map"
  "$client/runtime/query_compiler_fast_bg.mysql.mjs"
  "$client/runtime/query_compiler_fast_bg.sqlite.wasm-base64.js"
)
for path in "${kept[@]}" "${removed[@]}"; do file "$path"; done
printf '{\n  "prunedAt": "Tue, 29 Dec 2026 05:42:57 GMT",\n  "storeDir": "/s"\n}\n' > "$app/node_modules/.modules.yaml"
printf '{\n  "lastValidatedTimestamp": 1798522977055,\n  "projects": {}\n}\n' > "$app/node_modules/.pnpm-workspace-state-v1.json"

bash "$root/prune-server-deps.sh" "$app"

for path in "${kept[@]}"; do [[ -f "$pnpm/$path" ]] || fail "removed $path"; done
for path in "${removed[@]}"; do [[ ! -e "$pnpm/$path" ]] || fail "kept $path"; done
grep -qx '  "prunedAt": "Thu, 01 Jan 1970 00:00:00 GMT",' "$app/node_modules/.modules.yaml" || fail "prune time left in"
[[ ! -e "$app/node_modules/.pnpm-workspace-state-v1.json" ]] || fail "file times left in"
if bash "$root/prune-server-deps.sh" "$app/nothing" >/dev/null 2>&1; then
  fail "expected a directory without dependencies to fail"
fi
echo "prune-server-deps smoke passed"
