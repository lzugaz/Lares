#!/usr/bin/env bash
# Removes files from the server image's production dependencies that nothing reads when it runs,
# and the install times pnpm records, so the same dependencies always make the same layer.
# Source maps of code the server runs stay: it uses them for the stack traces in its logs.
set -euo pipefail
modules="${1:?usage: prune-server-deps.sh <app directory>}/node_modules"
[[ -d "$modules/.pnpm" ]] || { echo "No installed dependencies under $modules." >&2; exit 1; }

# Type declarations and their maps. Node never loads a declaration. The TypeScript compiler
# packages keep theirs: a compiler reads them as its standard library.
find "$modules/.pnpm" \
  \( -path "$modules/.pnpm/typescript@*" -o -path "$modules/.pnpm/@typescript+*" \) -prune -o \
  -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.d.ts.map' \
  -o -name '*.d.mts.map' -o -name '*.d.cts.map' \) -exec rm -f {} +

# Mermaid runs only in browsers: the web build bundles it, and the API sends mermaid.min.js.
find "$modules/.pnpm" -type f -name '*.map' \
  \( -path "$modules/.pnpm/mermaid@*" -o -path "$modules/.pnpm/@mermaid-js+parser@*" \) -exec rm -f {} +

# The generated database client is PostgreSQL's; these compile queries for other databases.
find "$modules/.pnpm" -type f -path '*/@prisma/client/runtime/query_compiler_*' \
  \( -name '*.cockroachdb.*' -o -name '*.mysql.*' -o -name '*.sqlite.*' -o -name '*.sqlserver.*' \) \
  -exec rm -f {} +

if [[ -f "$modules/.modules.yaml" ]]; then
  sed -i -E 's/("?prunedAt"?: *)("[^"]*"|.*[^,])(,?)$/\1"Thu, 01 Jan 1970 00:00:00 GMT"\3/' "$modules/.modules.yaml"
fi
# pnpm's record of file times, read only to verify dependencies before a run, which
# pnpm-workspace.yaml turns off.
rm -f "$modules/.pnpm-workspace-state-v1.json"
