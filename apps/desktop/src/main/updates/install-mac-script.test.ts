import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  path.resolve(import.meta.dirname, "../../../../../scripts/install-mac.sh"),
  "utf8",
);

describe("Mac install script", () => {
  it("reads the latest release of this repository and checks the disk image against the feed", () => {
    expect(source).toContain('REPO="lzugaz/Lares"');
    expect(source).toContain("https://api.github.com/repos/$REPO/releases/latest");
    expect(source).toContain("latest-mac.yml");
    expect(source).toContain("openssl dgst -sha512");
    expect(source).toContain("set -euo pipefail");
  });

  it("installs the disk image without sudo and clears the quarantine flag", () => {
    expect(source).not.toMatch(/\bsudo\b/);
    expect(source).toContain("hdiutil attach -nobrowse -readonly");
    expect(source).toContain("xattr -dr com.apple.quarantine");
  });

  it("is the same file the website serves at /install.sh", () => {
    const served = readFileSync(
      path.resolve(import.meta.dirname, "../../../../../site/public/install.sh"),
      "utf8",
    );
    expect(served).toBe(source);
  });
});
