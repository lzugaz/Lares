import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const source = readFileSync(
  path.resolve(import.meta.dirname, "../../../../../.github/workflows/release-lares-mac.yml"),
  "utf8",
);
const workflow = parse(source) as {
  on: { push: { tags: string[] }; workflow_dispatch: unknown };
  jobs: Record<string, { if?: string; "runs-on": string; steps: { run?: string }[] }>;
};

describe("Lares Mac release workflow", () => {
  it("runs for version tags and by hand, on an Apple silicon runner", () => {
    expect(workflow.on.push.tags).toEqual(["v*"]);
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(workflow.jobs.build?.["runs-on"]).toMatch(/^macos-/);
  });

  it("needs no signing or notarization credentials", () => {
    expect(source).not.toMatch(/\$\{\{\s*secrets\.(?!GITHUB_TOKEN)/);
    expect(source).not.toMatch(/CSC_LINK|APPLE_/);
  });

  it("publishes only from a tag, with the server bundle beside the app at the address the app reads", () => {
    expect(workflow.jobs.publish?.if).toBe("github.ref_type == 'tag'");
    expect(source).toContain("/releases/download/");
    expect(source).toContain("rakazo-server-darwin-arm64-$RELEASE_VERSION.tar.xz");
    expect(source).toContain("release-files/*");
    expect(source).toContain("--universal");
  });
});
