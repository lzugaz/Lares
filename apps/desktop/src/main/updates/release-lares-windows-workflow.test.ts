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
      new Set(["GITHUB_TOKEN", "AZURE_TENANT_ID", "AZURE_CLIENT_ID", "AZURE_CLIENT_SECRET"]),
    );
    expect(source.match(/verifyUpdateCodeSignature=false/g)).toHaveLength(1);
    expect(source.lastIndexOf("verifyUpdateCodeSignature=false")).toBeGreaterThan(
      source.indexOf("\n          else\n"),
    );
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
