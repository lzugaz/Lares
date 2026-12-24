import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

describe("retry-unstarted-build", () => {
  it("tries again until GitHub has a runner, then stops when the build finishes", () => {
    const states = ["completed cancelled", "queued ", "completed failure", "in_progress "];
    expect(retry([...states, "completed success"], NO_RUNNER)).toEqual({
      status: 0,
      calls: ["rerun", "rerun"],
    });
  });

  it("leaves a build that started and failed alone", () => {
    expect(retry(["completed failure"], "Process completed with exit code 1.")).toEqual({
      status: 0,
      calls: [],
    });
  });

  it("hands over to a new run before its own time is up", () => {
    expect(retry(["queued "], NO_RUNNER, { RETRY_FOR_SECONDS: "1" })).toEqual({
      status: 0,
      calls: ["workflow run release-lares-retry.yml --repo lzugaz/Lares --field run=12"],
    });
  });
});
