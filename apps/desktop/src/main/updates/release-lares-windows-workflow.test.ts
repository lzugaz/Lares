import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const source = readFileSync(
  path.resolve(import.meta.dirname, "../../../../../.github/workflows/release-lares-windows.yml"),
  "utf8",
);
const workflow = parse(source) as {
  on: { push: { tags: string[] }; workflow_dispatch: unknown };
  jobs: Record<string, { if?: string; "runs-on": string }>;
};

describe("Lares Windows release workflow", () => {
  it("runs for version tags and by hand, on Windows", () => {
    expect(workflow.on.push.tags).toEqual(["v*"]);
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(workflow.jobs.build?.["runs-on"]).toMatch(/^windows-/);
  });

  it("is unsigned, so it needs no secrets and turns off the signed-update check", () => {
    expect(source).not.toMatch(/\$\{\{\s*secrets\.(?!GITHUB_TOKEN)/);
    expect(source).toContain("-c.win.verifyUpdateCodeSignature=false");
  });

  it("only uploads from a tag, to a release the Mac workflow creates", () => {
    expect(workflow.jobs.publish?.if).toBe("github.ref_type == 'tag'");
    expect(source).toContain("--clobber");
    expect(source).not.toContain("gh release create");
  });

  it("pins every action to a commit", () => {
    for (const [, reference] of source.matchAll(/uses:\s+([^\s#]+)/g)) {
      expect(reference).toMatch(/@[0-9a-f]{40}$/);
    }
  });
});
