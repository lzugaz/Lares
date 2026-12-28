// Builds the Microsoft Store package (.appx) of the desktop app, into out/store. The NSIS installer
// is built without this script and is not changed by it. Build the web and desktop apps first.
//
// Partner Center shows the three values; none is secret. Unset, placeholders make a test package
// that cannot be uploaded: STORE_IDENTITY_NAME, STORE_PUBLISHER, STORE_PUBLISHER_NAME.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { SCREEN_DRIVER_RELEASES } from "../src/main/this-computer/screen-driver-releases.ts";

if (process.platform !== "win32") throw new Error("The Store package is built on Windows.");

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "out", "store");
const require = createRequire(import.meta.url);
const { version } = require("../package.json");

const PLACEHOLDERS = {
  STORE_IDENTITY_NAME: "Lares.Placeholder",
  STORE_PUBLISHER: "CN=Lares-Placeholder",
  STORE_PUBLISHER_NAME: "Lares Placeholder",
};
const value = (name) => process.env[name]?.trim() || PLACEHOLDERS[name];
const identity = value("STORE_IDENTITY_NAME");
const publisher = value("STORE_PUBLISHER");
const publisherName = value("STORE_PUBLISHER_NAME");

// The Store wants a.b.c.0 and no leading zero, so the major version goes up by one: 0.1.15 is
// 1.1.15.0, and every later release stays higher. The app itself keeps its own version.
const [major, minor, patch] = version.split(".").map(Number);
const storeVersion = `${major + 1}.${minor}.${patch}.0`;

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** The pinned driver release the NSIS app downloads when first used, checked the same way. */
async function screenDriver(folder) {
  const release = SCREEN_DRIVER_RELEASES.win32;
  const response = await fetch(release.url);
  if (!response.ok) throw new Error(`The screen driver download answered ${response.status}.`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (sha256(archive) !== release.sha256)
    throw new Error("The screen driver archive is not the pinned one.");
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, "driver.tar.gz");
  writeFileSync(file, archive);
  const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  execFileSync(tar, ["-xzf", file, "-C", folder, release.driver]);
  rmSync(file);
  if (sha256(readFileSync(path.join(folder, release.driver))) !== release.driverSha256)
    throw new Error("The screen driver is not the pinned one.");
  copyFileSync(path.join(root, "..", "..", "LICENSE"), path.join(folder, "LICENSE"));
  copyFileSync(
    path.join(import.meta.dirname, "store", "agent-desktop-NOTICE.txt"),
    path.join(folder, "NOTICE.txt"),
  );
}

rmSync(out, { recursive: true, force: true });
execFileSync(
  process.execPath,
  [
    require.resolve("electron-builder/cli.js"),
    "--win",
    "appx",
    "--x64",
    "--publish",
    "never",
    `-c.directories.output=${out}`,
    `-c.appx.identityName=${identity}`,
    `-c.appx.publisher=${publisher}`,
    `-c.appx.publisherDisplayName=${publisherName}`,
  ],
  { cwd: root, stdio: "inherit", env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: "false" } },
);

// electron-builder's package is opened once to add the driver, set the Store version and index
// the tiles into one resources.pri.
const builderRequire = createRequire(require.resolve("electron-builder/package.json"));
const { getWindowsKitsBundle } = builderRequire("app-builder-lib/out/toolsets/windows");
const { Arch } = builderRequire("builder-util");
const { kit } = await getWindowsKitsBundle({ winCodeSign: undefined, arch: Arch.x64 });
const tool = (name, args) => execFileSync(path.join(kit, name), args, { stdio: "inherit" });

const built = path.join(
  out,
  readdirSync(out).find((name) => name.endsWith(".appx")),
);
const content = path.join(out, "content");
tool("makeappx.exe", ["unpack", "/o", "/p", built, "/d", content]);
for (const name of readdirSync(content)) {
  if (/^(resources.*\.pri|AppxBlockMap\.xml|\[Content_Types\]\.xml)$/i.test(name))
    rmSync(path.join(content, name));
}
await screenDriver(path.join(content, "app", "resources", "screen-driver"));

const manifestFile = path.join(content, "AppxManifest.xml");
const manifest = readFileSync(manifestFile, "utf8");
const versioned = manifest.replace(/(<Identity\b[^>]*?\bVersion=")[^"]+"/, `$1${storeVersion}"`);
if (!versioned.includes(`Version="${storeVersion}"`))
  throw new Error("The manifest has no version.");
writeFileSync(manifestFile, versioned);

const tiles = path.join(out, "tiles");
cpSync(path.join(content, "assets"), path.join(tiles, "assets"), { recursive: true });
tool("makepri.exe", [
  "new",
  "/o",
  "/pr",
  tiles,
  "/cf",
  path.join(import.meta.dirname, "store", "priconfig.xml"),
  "/mn",
  manifestFile,
  "/of",
  path.join(content, "resources.pri"),
]);

const appx = path.join(out, `Lares-Store-${storeVersion}.appx`);
rmSync(built);
tool("makeappx.exe", ["pack", "/o", "/d", content, "/p", appx]);
rmSync(tiles, { recursive: true, force: true });
rmSync(content, { recursive: true, force: true });

const placeholder = identity === PLACEHOLDERS.STORE_IDENTITY_NAME;
writeFileSync(
  path.join(out, "store-package.json"),
  `${JSON.stringify({ file: appx, identity, publisher, version: storeVersion, placeholder }, null, 2)}\n`,
);
console.log(
  `Store package ${storeVersion}${placeholder ? " (placeholder identity)" : ""}: ${appx}`,
);
