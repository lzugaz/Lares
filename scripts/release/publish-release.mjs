// Publishes one platform's files on the GitHub release for a tag. The Mac and Windows workflows
// both run this, in either order, so neither waits for the other.
//
// Installed apps, the website and install.sh all read the latest release, so it must always hold
// an installer and an update feed for both platforms. The first platform to finish therefore
// carries over the other one's files from the previous release; the other replaces them when its
// build is ready. The feed names the older version, so nobody is offered an update early.
//
//   node scripts/release/publish-release.mjs <mac|windows> <directory> <tag>
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PLATFORMS = {
  mac: { feed: "latest-mac.yml", installer: /\.(dmg|pkg|zip)(\.blockmap)?$/ },
  windows: { feed: "latest.yml", installer: /^Lares-Setup-.+\.exe(\.blockmap)?$/ },
};

const NOTES = `**Mac:** download the \`.pkg\` below and open it to install Lares. Your Mac may first say it cannot be opened: open System Settings, then Privacy & Security, scroll down and click Open Anyway, then open the file again. You only do this once. The \`.dmg\` is the same app to drag into Applications yourself.

**Windows:** download \`Lares-Setup\` below and open it.

If a file's name has an older version number than this release, the new one for that system is still being built and will replace it here.

The other files are used by the app itself.
`;

const [platform, directory, tag] = process.argv.slice(2);
const repository = process.env.GITHUB_REPOSITORY;
if (!Object.hasOwn(PLATFORMS, platform ?? "") || !directory || !repository) {
  throw new Error("Usage: publish-release.mjs <mac|windows> <directory> <tag>");
}
if (!/^v\d+\.\d+\.\d+$/.test(tag ?? "")) throw new Error(`${tag} is not a release tag.`);
const own = PLATFORMS[platform];
const other = PLATFORMS[platform === "mac" ? "windows" : "mac"];

const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
/** GitHub can answer 404 for a moment on a release it has just made. Uploads replace, so repeating is safe. */
function ghRetrying(...args) {
  const pause = Number(process.env.RELEASE_RETRY_MS ?? 15_000);
  for (let left = 4; ; left -= 1) {
    try {
      return gh(...args);
    } catch (error) {
      if (left === 0) throw error;
      console.log(`GitHub refused; trying again in ${pause} ms.`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
    }
  }
}
const belongsTo = (side, name) => name === side.feed || side.installer.test(name);

// Listing also returns drafts, which looking a release up by its tag does not.
const releases = () => JSON.parse(gh("api", `repos/${repository}/releases?per_page=100`));
const find = () => releases().find((release) => release.tag_name === tag);

/** The feed goes last, so it never names a file that is not there yet. */
function upload(folder, names, feed) {
  const files = names.filter((name) => name !== feed);
  const send = (list) =>
    ghRetrying(
      "release",
      "upload",
      tag,
      ...list.map((name) => path.join(folder, name)),
      "--repo",
      repository,
      "--clobber",
    );
  if (files.length > 0) send(files);
  send([feed]);
}

function isOlder(left, right) {
  const parts = (value) => value.slice(1).split(".").map(Number);
  const [a, b] = [parts(left), parts(right)];
  const index = a.findIndex((part, at) => part !== b[at]);
  return index !== -1 && a[index] < b[index];
}

const names = readdirSync(directory);
if (!names.includes(own.feed)) throw new Error(`${directory} has no ${own.feed}.`);

if (!find()) {
  // A draft stays private until every file is attached, so nobody gets a partial release.
  gh(
    "release",
    "create",
    tag,
    "--repo",
    repository,
    "--draft",
    "--verify-tag",
    "--title",
    `Lares ${tag}`,
    "--notes",
    NOTES,
    "--generate-notes",
  );
}
upload(directory, names, own.feed);

const release = find();
if (!release) throw new Error(`Release ${tag} is missing after its files were uploaded.`);
for (const asset of release.assets) {
  if (belongsTo(own, asset.name) && !names.includes(asset.name)) {
    gh("api", "--method", "DELETE", `repos/${repository}/releases/assets/${asset.id}`);
  }
}

if (release.draft) {
  const published = releases().filter(
    (item) => !item.draft && !item.prerelease && /^v\d+\.\d+\.\d+$/.test(item.tag_name),
  );
  const newest = published.reduce(
    (best, item) => (!best || isOlder(best.tag_name, item.tag_name) ? item : best),
    undefined,
  );
  const latest = !newest || isOlder(newest.tag_name, tag);

  const missing = !release.assets.some((asset) => asset.name === other.feed);
  const standIns = (newest?.assets ?? [])
    .map((asset) => asset.name)
    .filter((name) => belongsTo(other, name));
  if (latest && missing && standIns.includes(other.feed)) {
    const folder = mkdtempSync(path.join(tmpdir(), "lares-release-"));
    try {
      gh(
        "release",
        "download",
        newest.tag_name,
        "--repo",
        repository,
        "--dir",
        folder,
        ...standIns.flatMap((name) => ["--pattern", name]),
      );
      upload(folder, standIns, other.feed);
      console.log(`Carried over ${standIns.length} files from ${newest.tag_name}.`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
  gh("release", "edit", tag, "--repo", repository, "--draft=false", `--latest=${latest}`);
}
console.log(`Published the ${platform} files on ${tag}.`);
