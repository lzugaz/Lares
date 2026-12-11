#!/usr/bin/env bash
set -euo pipefail

# compat-shim(after v0.23.0): an install made before the rename still sets RAKAZO_* names.
for legacy_name in $(compgen -v RAKAZO_ || true); do
  current_name="LARES_${legacy_name#RAKAZO_}"
  [[ -n "${!current_name+x}" ]] || export "${current_name}=${!legacy_name}"
done

# Render names the service's public address only at runtime. A custom domain is set in
# BETTER_AUTH_URL, which the other origins follow.
export BETTER_AUTH_URL="${BETTER_AUTH_URL:-${RENDER_EXTERNAL_URL:?Render did not set RENDER_EXTERNAL_URL}}"
export WEB_ORIGIN="${WEB_ORIGIN:-$BETTER_AUTH_URL}"
export API_URL="${API_URL:-$BETTER_AUTH_URL}"
host="${BETTER_AUTH_URL#*://}"
export LARES_HOST="${LARES_HOST:-${host%%[:/]*}}"
if [[ -n "${RENDER_EXTERNAL_HOSTNAME:-}" ]]; then
  export LARES_ALLOWED_HOSTS="${LARES_ALLOWED_HOSTS:+$LARES_ALLOWED_HOSTS,}$RENDER_EXTERNAL_HOSTNAME"
fi
# Render's edge appends to a caller's own X-Forwarded-For; True-Client-IP is the address it saw.
export CLIENT_IP_HEADER="${CLIENT_IP_HEADER:-true-client-ip}"
export SANDBOX_PROVIDER="${SANDBOX_PROVIDER:-}"

exec bash "$(dirname "$0")/../railway/start.sh" migrate render
