import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const source = readFileSync(
  path.resolve(import.meta.dirname, "../../../../../.github/workflows/release-lares-mac.yml"),
  "utf8",
);
const signingScript = path.resolve(import.meta.dirname, "../../../scripts/mac-signing.mjs");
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

  it("signs and notarizes only when every Apple credential is set, and stops on half a setup", () => {
    const check = (env: Record<string, string>) =>
      spawnSync(process.execPath, [signingScript, "--check"], { env, encoding: "utf8" });
    const all = {
      CSC_LINK: "certificate",
      CSC_KEY_PASSWORD: "password",
      CSC_INSTALLER_LINK: "installer certificate",
      APPLE_API_KEY_ID: "key",
      APPLE_API_ISSUER: "issuer",
      APPLE_API_KEY_P8: "p8",
    };
    // GitHub passes an unset secret as an empty string.
    const none = Object.fromEntries(Object.keys(all).map((name) => [name, ""]));
    expect(check(none).stdout.trim()).toBe("adhoc");
    expect(check(all).stdout.trim()).toBe("signed");
    const partial = check({ ...all, APPLE_API_ISSUER: "" });
    expect(partial.status).not.toBe(0);
    expect(partial.stderr).toContain("Missing: APPLE_API_ISSUER.");
  });

  it("turns the ad-hoc configuration into one that must be signed and notarized", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "mac-signing-"));
    try {
      const file = path.join(directory, "package.json");
      copyFileSync(path.resolve(import.meta.dirname, "../../../package.json"), file);
      execFileSync(process.execPath, [signingScript, file]);
      const { build } = JSON.parse(readFileSync(file, "utf8"));
      expect(build.forceCodeSigning).toBe(true);
      expect(build.mac.notarize).toBe(true);
      expect(build.mac.entitlements).toBe("assets/entitlements.mac.plist");
      expect(build.mac).not.toHaveProperty("identity");
      // null would leave the installer unsigned, and a download of it blocked.
      expect(build.pkg).not.toHaveProperty("identity");
      expect(build.pkg.installLocation).toBe("/Applications");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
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
