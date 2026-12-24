#!/usr/bin/env bash
# Run from the checkout of a release tag. Waits for lares-ci on the tagged commit, because a tag is
# usually pushed while that run is still going. Needs GH_TOKEN with actions: read.
set -euo pipefail
: "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}" "${GITHUB_REF_NAME:?}"
interval="${POLL_SECONDS:-30}"
# How long to wait for a run to appear at all, and for a running one to finish.
appear="${APPEAR_SECONDS:-300}"
finish="${FINISH_SECONDS:-3000}"

version="$(node -p "require('./apps/desktop/package.json').version")"
if [[ "${GITHUB_REF_NAME}" != "v${version}" ]]; then
  echo "::error::Tag ${GITHUB_REF_NAME} does not match the desktop version ${version} in apps/desktop/package.json."
  exit 1
fi

waited=0
while true; do
  # One line per run: "completed success", "in_progress null" and so on.
  runs="$(gh api "repos/${GITHUB_REPOSITORY}/actions/workflows/lares-ci.yml/runs?head_sha=${GITHUB_SHA}&per_page=50" \
    --jq '.workflow_runs[] | select(.event != "pull_request") | "\(.status) \(.conclusion)"')"
  if grep -qx 'completed success' <<<"${runs}"; then
    echo "lares-ci passed on ${GITHUB_SHA}."
    exit 0
  fi
  if [[ -z "${runs}" ]]; then
    ((waited < appear)) || { echo "::error::lares-ci never ran on ${GITHUB_SHA}. Tag a commit that is on main."; exit 1; }
  elif grep -qv '^completed ' <<<"${runs}"; then
    ((waited < finish)) || { echo "::error::lares-ci is still running on ${GITHUB_SHA}. Re-run this job when it ends."; exit 1; }
  else
    echo "::error::lares-ci did not pass on ${GITHUB_SHA}. Fix it, or re-run it, before releasing."
    exit 1
  fi
  echo "Waiting for lares-ci on ${GITHUB_SHA}..."
  sleep "${interval}"
  waited=$((waited + interval))
done
