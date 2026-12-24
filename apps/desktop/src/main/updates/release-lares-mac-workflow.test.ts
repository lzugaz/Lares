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
  jobs: Record<
    string,
    {
      if?: string;
      needs?: string | string[];
      "runs-on": string;
      permissions?: Record<string, string>;
      steps: { run?: string; uses?: string }[];
    }
  >;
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
    expect(source).toContain("lares-server-darwin-arm64-$RELEASE_VERSION.tar.xz");
    expect(source).toContain("publish-release.mjs mac release-files");
    expect(source).toContain("group: publish-lares-release-${{ github.ref }}");
    expect(source).toContain("--universal");
  });

  it("publishes the decision engine image for both architectures with the workflow token, from a tag only", () => {
    const image = workflow.jobs["laya-image"];
    // Windows uses the image too, so it must not wait for a Mac to be free.
    expect(image?.needs).toBe("version");
    expect(image?.permissions).toEqual({ contents: "read", packages: "write" });
    expect(source).toContain("infra/laya/Dockerfile");
    expect(source).toContain("platforms: linux/${{ matrix.arch }}");
    expect(source).toContain("push: ${{ github.ref_type == 'tag' }}");
    expect(source).toContain("password: ${{ secrets.GITHUB_TOKEN }}");
    expect(workflow.jobs["laya-manifest"]?.if).toBe("github.ref_type == 'tag'");
    expect(source).toContain('"$image:$RELEASE_TAG-arm64" "$image:$RELEASE_TAG-amd64"');
    for (const job of ["laya-image", "laya-manifest"])
      for (const step of workflow.jobs[job]?.steps ?? [])
        if (step.uses) expect(step.uses).toMatch(/@[0-9a-f]{40}$/);
  });
});
