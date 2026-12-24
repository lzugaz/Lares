#!/usr/bin/env bash
# Re-runs a release build that GitHub cancelled because it had no computer free to start it on.
# A build that started and failed is a real failure and is left alone, and so is one that a person
# cancelled.
#
#   retry-unstarted-build.sh <run id>
set -euo pipefail

run="${1:?Usage: retry-unstarted-build.sh <run id>}"
repo="${GITHUB_REPOSITORY:?}"
pause="${RETRY_PAUSE_SECONDS:-300}"
poll="${RETRY_POLL_SECONDS:-60}"
# A job may last six hours; stop a little before.
deadline=$((SECONDS + ${RETRY_FOR_SECONDS:-20000}))

never_started() {
  local job
  for job in $(gh api "repos/$repo/actions/runs/$run/jobs" \
    --jq '.jobs[] | select(.conclusion == "cancelled" or .conclusion == "failure") | .id'); do
    if gh api "repos/$repo/check-runs/$job/annotations" --jq '.[].message' |
      grep -Fq "not acquired by Runner"; then
      return 0
    fi
  done
  return 1
}

while ((SECONDS < deadline)); do
  state="$(gh api "repos/$repo/actions/runs/$run" --jq '.status + " " + (.conclusion // "")')"
  case "$state" in
    "completed success")
      echo "The build finished."
      exit 0
      ;;
    completed*)
      if ! never_started; then
        echo "The build did not fail for lack of a runner, so it is not retried."
        exit 0
      fi
      echo "GitHub had no runner free. Trying again in $pause seconds."
      sleep "$pause"
      # Someone may have restarted it meanwhile; the next look at its state settles it.
      gh api --method POST "repos/$repo/actions/runs/$run/rerun-failed-jobs" --silent || true
      ;;
  esac
  sleep "$poll"
done
# A new run of the retry workflow takes over, so the build is tried for as long as it takes.
gh workflow run release-lares-retry.yml --repo "$repo" --field "run=$run"
echo "Still no runner free. A new retry run carries on."
