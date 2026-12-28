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
  jobs: Record<string, { if?: string; needs?: string[]; "runs-on": string }>;
};

describe("Lares Windows release workflow", () => {
  it("runs for version tags and by hand, on Windows", () => {
    expect(workflow.on.push.tags).toEqual(["v*"]);
    expect(workflow.on).toHaveProperty("workflow_dispatch");
    expect(workflow.jobs.build?.["runs-on"]).toMatch(/^windows-/);
  });

  it("signs with Trusted Signing only when every secret and variable is set", () => {
    for (const name of ["AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"]) {
      expect(source).toContain(`${name}: \${{ secrets.${name} }}`);
      expect(source).toContain(`-n "$${name}"`);
    }
    for (const name of [
      "TRUSTED_SIGNING_ENDPOINT",
      "TRUSTED_SIGNING_ACCOUNT",
      "TRUSTED_SIGNING_PROFILE",
      "WINDOWS_PUBLISHER_NAME",
    ]) {
      expect(source).toContain(`${name}: \${{ vars.${name} }}`);
      expect(source).toContain(`-n "$${name}"`);
    }
    for (const option of [
      "endpoint",
      "codeSigningAccountName",
      "certificateProfileName",
      "publisherName",
    ]) {
      expect(source).toContain(`-c.win.azureSignOptions.${option}=`);
    }
  });

  it("turns off the signed-update check only in the unsigned branch, and reads no other secrets", () => {
    const secrets = [...source.matchAll(/\$\{\{\s*secrets\.(\w+)/g)].map((m) => m[1]);
    expect(new Set(secrets)).toEqual(
      new Set([
        "GITHUB_TOKEN",
        "AZURE_TENANT_ID",
        "AZURE_CLIENT_ID",
        "AZURE_CLIENT_SECRET",
        "SIGNPATH_API_TOKEN",
        "WINGET_TOKEN",
      ]),
    );
    expect(source.match(/verifyUpdateCodeSignature=false/g)).toHaveLength(1);
    expect(source.lastIndexOf("verifyUpdateCodeSignature=false")).toBeGreaterThan(
      source.indexOf("\n          else\n"),
    );
  });

  it("signs with SignPath only when its secret and variables are set, and prefers it over Azure", () => {
    expect(source).toContain(`SIGNPATH_API_TOKEN: \${{ secrets.SIGNPATH_API_TOKEN }}`);
    for (const name of [
      "SIGNPATH_ORGANIZATION_ID",
      "SIGNPATH_PROJECT_SLUG",
      "SIGNPATH_SIGNING_POLICY_SLUG",
    ]) {
      expect(source).toContain(`${name}: \${{ vars.${name} }}`);
      expect(source).toContain(`-n "$${name}"`);
    }
    const signed = "steps.signing.outputs.mode == 'signpath'";
    expect(source).toContain(`if: ${signed}`);
    expect(source).toContain("SignPath/github-action-submit-signing-request@");
    expect(source).toContain('publisherName = ["SignPath Foundation"]');
    expect(source).toContain("node apps/desktop/scripts/refresh-update-feed.mjs");
    expect(source.indexOf('"$SIGNING_MODE" == "signpath"')).toBeLessThan(
      source.indexOf("Signing with Azure Trusted Signing"),
    );
    const order = ["Package the x64", "Sign the installer with SignPath", "Check the installer"];
    const at = order.map((name) => source.indexOf(`name: ${name}`));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at).not.toContain(-1);
  });

  it("opens a winget pull request only for a tag, after the release is attached, when the token is set", () => {
    const winget = workflow.jobs.winget;
    expect(winget).toBeDefined();
    expect(winget?.if).toBe("github.ref_type == 'tag'");
    expect(winget?.needs).toEqual(["build", "publish"]);
    expect(source).toContain(`WINGET_TOKEN: \${{ secrets.WINGET_TOKEN }}`);
    expect(source).toContain("vedantmgoyal9/winget-releaser@");
    expect(source).toContain("identifier: Lzugaz.Lares");
    expect(source).toContain("if: steps.check.outputs.run == 'true'");
  });

  it("publishes only from a tag, once the server images exist, without waiting for the Mac build", () => {
    const publish = workflow.jobs.publish;
    expect(publish?.if).toBe("github.ref_type == 'tag'");
    expect(publish?.needs).toEqual(["build", "update-check", "always-on-check", "server-images"]);
    expect(source).toContain("publish-release.mjs windows release-files");
    expect(source).toContain("group: publish-lares-release-${{ github.ref }}");
  });

  it("pins every action to a commit", () => {
    for (const [, reference] of source.matchAll(/uses:\s+([^\s#]+)/g)) {
      expect(reference).toMatch(/@[0-9a-f]{40}$/);
    }
  });
});
