import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Usage: node packaging/winget/render.mjs <version> <installer.exe> <output directory>
// Fills the version and the installer's sha256 into the templates next to this file, for the one-time
// manual submission to microsoft/winget-pkgs. Later versions are submitted by the release workflow.
const [version, installer, output] = process.argv.slice(2);
if (!/^\d+\.\d+\.\d+$/.test(version ?? "") || !installer || !output) {
  throw new Error("Usage: render.mjs <version> <installer.exe> <output directory>");
}
const sha256 = createHash("sha256").update(readFileSync(installer)).digest("hex").toUpperCase();
const here = import.meta.dirname;
mkdirSync(output, { recursive: true });
for (const name of readdirSync(here).filter((file) => file.endsWith(".yaml"))) {
  const text = readFileSync(path.join(here, name), "utf8")
    .replaceAll("0.0.0", version)
    .replace("0".repeat(64), sha256);
  writeFileSync(path.join(output, name), text);
}
