import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parse, stringify } from "yaml";

// electron-builder's own blockmap writer, so the updater reads what it would have published.
const builder = createRequire(createRequire(import.meta.url).resolve("electron-builder"));
const { buildBlockMap } = builder("app-builder-lib/out/targets/blockmap/blockmap");

// After the installer is signed its bytes change, so latest.yml must carry the new sha512 and size
// or electron-updater rejects the download. The old blockmap describes the unsigned bytes, so it
// is made again: without it every update would download the whole installer.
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
const installer = path.join(directory, feed.path);
await buildBlockMap(installer, "gzip", `${installer}.blockmap`);
writeFileSync(feedPath, stringify(feed));
