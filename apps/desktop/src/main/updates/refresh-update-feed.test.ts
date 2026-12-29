import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

describe("refresh-update-feed script", () => {
  it("points latest.yml at the signed installer and remakes its blockmap", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "feed-"));
    try {
      const signed = Buffer.from("signed installer bytes");
      writeFileSync(path.join(dir, "Lares-Setup-1.2.3.exe"), signed);
      writeFileSync(path.join(dir, "Lares-Setup-1.2.3.exe.blockmap"), "old");
      writeFileSync(
        path.join(dir, "latest.yml"),
        [
          "version: 1.2.3",
          "files:",
          "  - url: Lares-Setup-1.2.3.exe",
          "    sha512: old",
          "    size: 1",
          "    blockMapSize: 9",
          "path: Lares-Setup-1.2.3.exe",
          "sha512: old",
          "releaseDate: '2026-01-01T00:00:00.000Z'",
          "",
        ].join("\n"),
      );
      const script = path.resolve(import.meta.dirname, "../../../scripts/refresh-update-feed.mjs");
      const run = spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
      expect(run.status, run.stderr).toBe(0);
      const sha512 = createHash("sha512").update(signed).digest("base64");
      const feed = parse(readFileSync(path.join(dir, "latest.yml"), "utf8"));
      expect(feed).toMatchObject({
        version: "1.2.3",
        sha512,
        path: "Lares-Setup-1.2.3.exe",
        files: [{ url: "Lares-Setup-1.2.3.exe", sha512, size: signed.length }],
      });
      expect(feed.files[0]).not.toHaveProperty("blockMapSize");
      // A partial update reads this, so it has to describe the signed bytes.
      const blockmap = JSON.parse(
        gunzipSync(readFileSync(path.join(dir, "Lares-Setup-1.2.3.exe.blockmap"))).toString(),
      ) as { files: { sizes: number[] }[] };
      expect(blockmap.files[0]?.sizes.reduce((sum, size) => sum + size, 0)).toBe(signed.length);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
