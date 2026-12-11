import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";

// After the installer is signed its bytes change, so latest.yml must carry the new sha512 and size
// or electron-updater rejects the download. The old blockmap describes the unsigned bytes, so it
// is removed and updates download the full installer.
const directory = process.argv[2];
if (!directory) throw new Error("A release directory is required.");
const feedPath = path.join(directory, "latest.yml");
const feed = parse(readFileSync(feedPath, "utf8"));
if (typeof feed?.path !== "string" || path.basename(feed.path) !== feed.path) {
  throw new Error("latest.yml must name the installer by file name.");
}
const bytes = readFileSync(path.join(directory, feed.path));
const sha512 = createHash("sha512").update(bytes).digest("base64");
feed.sha512 = sha512;
for (const file of feed.files ?? []) {
  if (file.url !== feed.path) continue;
  file.sha512 = sha512;
  file.size = bytes.length;
  // biome-ignore lint/performance/noDelete: the key must be absent from the YAML, not undefined.
  delete file.blockMapSize;
}
rmSync(path.join(directory, `${feed.path}.blockmap`), { force: true });
writeFileSync(feedPath, stringify(feed));
