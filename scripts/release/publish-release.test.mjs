import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// A `gh` that keeps releases in a JSON file. Asset contents are the version they were built for.
const FAKE_GH = `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(fs.readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const release = state.releases.find((item) => item.tag_name === args[2]);
const flag = (name) => args[args.indexOf(name) + 1];
if (args[0] === "api" && args[1] === "--method") {
  const id = Number(args[3].split("/").pop());
  for (const item of state.releases) item.assets = item.assets.filter((asset) => asset.id !== id);
} else if (args[0] === "api") {
  process.stdout.write(JSON.stringify(state.releases));
} else if (args[1] === "create") {
  state.releases.unshift({ tag_name: args[2], draft: true, prerelease: false, assets: [] });
} else if (args[1] === "upload") {
  if (!release) process.exit(1);
  for (const source of args.slice(3, args.indexOf("--repo"))) {
    const name = path.basename(source);
    release.assets = release.assets.filter((asset) => asset.name !== name);
    release.assets.push({ id: ++state.id, name, body: fs.readFileSync(source, "utf8") });
  }
} else if (args[1] === "download") {
  for (const asset of release.assets.filter((asset) => args.includes(asset.name)))
    fs.writeFileSync(path.join(flag("--dir"), asset.name), asset.body);
} else if (args[1] === "edit") {
  release.draft = false;
  if (args.includes("--latest=true")) state.latest = args[2];
}
fs.writeFileSync(file, JSON.stringify(state));
`;

const FILES = {
  mac: (version) => [
    `Lares-${version}-universal.pkg`,
    `Lares-${version}-universal.dmg`,
    `Lares-${version}-universal-mac.zip`,
    `Lares-${version}-universal-mac.zip.blockmap`,
    `lares-server-darwin-arm64-${version}.tar.xz`,
    "server-bundle.json",
    "latest-mac.yml",
  ],
  windows: (version) => [
    `Lares-Setup-${version}.exe`,
    `Lares-Setup-${version}.exe.blockmap`,
    "latest.yml",
  ],
};

let folder;
const statePath = () => path.join(folder, "state.json");
const state = () => JSON.parse(readFileSync(statePath(), "utf8"));
const assets = (tag) =>
  Object.fromEntries(
    state()
      .releases.find((item) => item.tag_name === tag)
      .assets.map((asset) => [asset.name, asset.body]),
  );

function publish(platform, version, tag = `v${version}`) {
  const files = path.join(folder, `${platform}-${version}`);
  mkdirSync(files, { recursive: true });
  for (const name of FILES[platform](version)) writeFileSync(path.join(files, name), version);
  const script = path.join(import.meta.dirname, "publish-release.mjs");
  execFileSync(process.execPath, [script, platform, files, tag], {
    stdio: "pipe",
    env: {
      ...process.env,
      PATH: `${folder}${path.delimiter}${process.env.PATH}`,
      FAKE_GH_STATE: statePath(),
      GITHUB_REPOSITORY: "lzugaz/Lares",
    },
  });
}

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "publish-release-"));
  writeFileSync(path.join(folder, "gh"), FAKE_GH);
  chmodSync(path.join(folder, "gh"), 0o755);
  writeFileSync(statePath(), JSON.stringify({ id: 0, latest: null, releases: [] }));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

describe("publish-release", () => {
  it.each([
    ["windows", "mac"],
    ["mac", "windows"],
  ])("lets %s go out first, with the previous %s files standing in", (first, second) => {
    publish("mac", "0.1.7");
    publish("windows", "0.1.7");

    publish(first, "0.1.8");
    const feeds = { mac: "latest-mac.yml", windows: "latest.yml" };
    expect(state().latest).toBe("v0.1.8");
    expect(assets("v0.1.8")[feeds[first]]).toBe("0.1.8");
    expect(assets("v0.1.8")[feeds[second]]).toBe("0.1.7");
    const installer = second === "mac" ? "Lares-0.1.7-universal.pkg" : "Lares-Setup-0.1.7.exe";
    expect(assets("v0.1.8")).toHaveProperty([installer]);
    // Each app version downloads its server bundle from its own release.
    expect(assets("v0.1.8")).not.toHaveProperty(["lares-server-darwin-arm64-0.1.7.tar.xz"]);

    publish(second, "0.1.8");
    expect(Object.keys(assets("v0.1.8")).sort()).toEqual(
      [...FILES.mac("0.1.8"), ...FILES.windows("0.1.8")].sort(),
    );
    expect(new Set(Object.values(assets("v0.1.8")))).toEqual(new Set(["0.1.8"]));
  });

  it("publishes the first release ever with nothing to carry over", () => {
    publish("windows", "0.1.0");
    expect(state().latest).toBe("v0.1.0");
    expect(Object.keys(assets("v0.1.0")).sort()).toEqual(FILES.windows("0.1.0").sort());
  });

  it("does not make an older version the latest", () => {
    publish("mac", "0.1.10");
    publish("windows", "0.1.9");
    expect(state().latest).toBe("v0.1.10");
    expect(assets("v0.1.9")).not.toHaveProperty(["latest-mac.yml"]);
  });

  it("can run twice, and publishes a draft that an earlier run left behind", () => {
    publish("mac", "0.1.7");
    const left = state();
    left.releases.unshift({ tag_name: "v0.1.8", draft: true, prerelease: false, assets: [] });
    writeFileSync(statePath(), JSON.stringify(left));
    publish("windows", "0.1.8");
    publish("windows", "0.1.8");
    expect(state().latest).toBe("v0.1.8");
    expect(state().releases).toHaveLength(2);
    expect(assets("v0.1.8")["latest-mac.yml"]).toBe("0.1.7");
  });

  it("refuses a tag that is not a version", () => {
    expect(() => publish("mac", "0.1.8", "main")).toThrow(/not a release tag/);
  });
});
