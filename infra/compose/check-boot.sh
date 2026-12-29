#!/usr/bin/env bash
# Boots a built app image as docker-compose.images.yml starts it (migrations, api, worker, web and
# the supervisor) against a throwaway Postgres, then loads a page and draws text. Pull requests run
# it so that an image missing a file it needs fails there rather than on a server.
# Usage: check-boot.sh <app image> [more compose files]
set -euo pipefail
image="${1:?usage: check-boot.sh <app image> [compose file...]}"
shift
root="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
project=lares-boot-check
web_port="${CHECK_BOOT_WEB_PORT:-5173}"
api_port="${CHECK_BOOT_API_PORT:-3100}"

# Throwaway values for this run only. The computer image is never started, so a small one stands in.
{
  for name in POSTGRES_PASSWORD POSTGRES_APP_PASSWORD BETTER_AUTH_SECRET ENCRYPTION_KEY \
    SCREEN_PROXY_SECRET SANDBOX_SUPERVISOR_TOKEN; do
    printf '%s=%s\n' "$name" "$(openssl rand -hex 32)"
  done
  printf '%s\n' LARES_IMAGE="$project" LARES_IMAGE_TAG=check \
    LARES_COMPUTER_IMAGE=busybox LARES_COMPUTER_IMAGE_TAG=1 \
    LARES_WEB_PORT="$web_port" LARES_API_PORT="$api_port" \
    BETTER_AUTH_URL="http://127.0.0.1:$web_port" WEB_ORIGIN="http://127.0.0.1:$web_port"
} >"$work/.env"

compose=(docker compose -p "$project" --env-file "$work/.env" -f "$root/docker-compose.images.yml")
for file in "$@"; do compose+=(-f "$file"); done

finish() {
  status=$?
  if ((status != 0)); then
    echo "The app image did not pass its boot check." >&2
    "${compose[@]}" ps --all >&2 || true
    "${compose[@]}" logs --no-color --tail 80 >&2 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans --timeout 10 >/dev/null 2>&1 || true
  docker image rm "$project:check" >/dev/null 2>&1 || true
  rm -rf -- "${work:?}"
  exit "$status"
}
trap finish EXIT

docker tag "$image" "$project:check"
# Compose waits for migrations to succeed and for the supervisor and api to be healthy.
timeout 300 "${compose[@]}" up -d web worker

healthy() {
  local id state
  for _ in $(seq 60); do
    id="$("${compose[@]}" ps --quiet "$1")"
    state="$(docker inspect --format '{{.State.Health.Status}}' "$id" 2>/dev/null || true)"
    [[ "$state" == healthy ]] && return 0
    sleep 3
  done
  echo "$1 did not become healthy." >&2
  return 1
}
for service in supervisor api worker; do healthy "$service"; done

fetch() {
  curl --fail --silent --show-error --max-time 30 --retry 30 --retry-delay 2 --retry-all-errors "$@"
}
web="http://127.0.0.1:$web_port"
fetch "$web/" --output "$work/page.html"
script="$(grep -oE '/assets/[^"]+\.js' "$work/page.html" | head -n 1)"
[[ -n "$script" ]] || { echo "The web page names no script." >&2; exit 1; }
fetch "$web$script" --output /dev/null
# The web server passes this on to the api, which reads it from the installed dependencies.
fetch "$web/api/v1/assets/mermaid.js" --output "$work/mermaid.js"
(($(wc -c <"$work/mermaid.js") > 100000)) || { echo "The diagram script is missing." >&2; exit 1; }

# Plot labels need Fontconfig and an installed font. Without them every letter is the same empty
# box, so two different words draw the same picture.
timeout 60 "${compose[@]}" exec -T api node --import tsx --input-type=module - <<'JS'
import { plotSvgToPng } from "/app/packages/adapters/src/tools/plot-tool.ts";

const draw = (text) =>
  plotSvgToPng(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><text x="4" y="28" font-family="sans-serif" font-size="24">${text}</text></svg>`,
  );
if ((await draw("iiiii")).equals(await draw("WWWWW"))) {
  throw new Error("Plot text was not drawn with a font.");
}
JS
running="$("${compose[@]}" ps --status running --services)"
for service in supervisor api worker web; do
  grep -qx "$service" <<<"$running" || { echo "$service stopped." >&2; exit 1; }
done
echo "The app image boots: migrations, api, worker, web and supervisor."
