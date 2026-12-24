import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";

// Answers each look at the run with the next line of `states`, and the last one from then on.
const FAKE_GH = `#!/usr/bin/env bash
cd "$(dirname "$0")"
case "$*" in
  *rerun-failed-jobs*) echo rerun >> calls ;;
  "workflow run"*) echo "$*" >> calls ;;
  */jobs*) echo 7 ;;
  */annotations*) cat annotation ;;
  *) head -n 1 states; if [ "$(wc -l < states)" -gt 1 ]; then sed 1d states > rest; mv rest states; fi ;;
esac
`;
const NO_RUNNER = "The job was not acquired by Runner of type hosted even after multiple attempts";

let folder;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "retry-build-"));
  writeFileSync(path.join(folder, "gh"), FAKE_GH);
  chmodSync(path.join(folder, "gh"), 0o755);
  writeFileSync(path.join(folder, "calls"), "");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

function retry(states, annotation, env = {}) {
  writeFileSync(path.join(folder, "states"), `${states.join("\n")}\n`);
  writeFileSync(path.join(folder, "annotation"), `${annotation}\n`);
  const script = path.join(import.meta.dirname, "retry-unstarted-build.sh");
  const { status } = spawnSync("bash", [script, "12"], {
    env: {
      ...process.env,
      PATH: `${folder}${path.delimiter}${process.env.PATH}`,
      GITHUB_REPOSITORY: "lzugaz/Lares",
      RETRY_PAUSE_SECONDS: "0",
      RETRY_POLL_SECONDS: "0",
      ...env,
    },
  });
  const calls = readFileSync(path.join(folder, "calls"), "utf8").split("\n").filter(Boolean);
  return { status, calls };
}

test("it tries again until GitHub has a runner, then stops when the build finishes", () => {
  const states = ["completed cancelled", "queued ", "completed failure", "in_progress "];
  const result = retry([...states, "completed success"], NO_RUNNER);
  assert.deepEqual(result, { status: 0, calls: ["rerun", "rerun"] });
});

test("it leaves a build that started and failed alone", () => {
  const result = retry(["completed failure"], "Process completed with exit code 1.");
  assert.deepEqual(result, { status: 0, calls: [] });
});

test("it hands over to a new run before its own time is up", () => {
  const result = retry(["queued "], NO_RUNNER, { RETRY_FOR_SECONDS: "1" });
  const handover = "workflow run release-lares-retry.yml --repo lzugaz/Lares --field run=12";
  assert.deepEqual(result, { status: 0, calls: [handover] });
});
