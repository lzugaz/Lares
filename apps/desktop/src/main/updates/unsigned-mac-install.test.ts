import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  adminOsascriptArgs,
  bundlePathFromExecutable,
  fileSha512,
  isAllowedDownloadUrl,
  isOsascriptCancel,
  isUnreplaceableLocation,
  pickMacZip,
  plistString,
  SWAP_SCRIPT,
  sha512Matches,
  stageUpdate,
  swapCommand,
  swapScriptArgs,
  zipDownloadUrl,
} from "./unsigned-mac-install.js";

const feed = {
  version: "0.1.1",
  files: [
    { url: "Lares-0.1.1-universal.dmg", sha512: "dmg", size: 2 },
    { url: "Lares-0.1.1-universal-mac.zip", sha512: "abc==", size: 10 },
  ],
};

const dirs: string[] = [];
function tmp() {
  const dir = mkdtempSync(path.join(tmpdir(), "lares-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("feed and download helpers", () => {
  it("picks the mac zip and rejects names that are not a plain zip file", () => {
    expect(pickMacZip(feed)).toEqual({
      fileName: "Lares-0.1.1-universal-mac.zip",
      sha512: "abc==",
      size: 10,
    });
    expect(pickMacZip({ files: [{ url: "../x-mac.zip", sha512: "a" }] })).toBeNull();
    expect(pickMacZip({ files: [{ url: "https://evil.test/x-mac.zip", sha512: "a" }] })).toBeNull();
    expect(pickMacZip({ files: [] })).toBeNull();
    expect(pickMacZip(null)).toBeNull();
  });

  it("builds the download url from the fixed repository only", () => {
    expect(zipDownloadUrl("0.1.1", "Lares-0.1.1-universal-mac.zip")).toBe(
      "https://github.com/lzugaz/Lares/releases/download/v0.1.1/Lares-0.1.1-universal-mac.zip",
    );
    expect(zipDownloadUrl("0.1.1/../x", "a-mac.zip")).toBeNull();
    expect(zipDownloadUrl("0.1.1", "a/b-mac.zip")).toBeNull();
    expect(isAllowedDownloadUrl("https://objects.githubusercontent.com/x")).toBe(true);
    expect(isAllowedDownloadUrl("http://github.com/x")).toBe(false);
    expect(isAllowedDownloadUrl("https://evil.test/x")).toBe(false);
  });

  it("checks the base64 sha512 of a whole file", async () => {
    const file = path.join(tmp(), "f.zip");
    writeFileSync(file, "hello");
    const expected = createHash("sha512").update("hello").digest("base64");
    expect(sha512Matches(await fileSha512(file), expected)).toBe(true);
    expect(sha512Matches(await fileSha512(file), "other")).toBe(false);
  });

  it("finds the bundle and refuses volumes and translocated copies", () => {
    expect(bundlePathFromExecutable("/Applications/Lares.app/Contents/MacOS/Lares")).toBe(
      "/Applications/Lares.app",
    );
    expect(bundlePathFromExecutable("/usr/bin/node")).toBeNull();
    expect(isUnreplaceableLocation("/Volumes/Lares/Lares.app")).toBe(true);
    expect(isUnreplaceableLocation("/private/var/AppTranslocation/X/d/Lares.app")).toBe(true);
    expect(isUnreplaceableLocation("/Applications/Lares.app")).toBe(false);
  });

  it("reads plist keys and builds admin arguments that keep each value separate", () => {
    const plist =
      "<key>CFBundleIdentifier</key>\n<string>app.lares</string><key>CFBundleShortVersionString</key><string>1.2.3</string>";
    expect(plistString(plist, "CFBundleIdentifier")).toBe("app.lares");
    const args = swapScriptArgs({
      pid: 7,
      bundle: "/Applications/My App.app",
      staged: "/t/n.app",
      aside: "/Applications/My App.app.old",
      stageDir: "/t",
      relaunch: true,
      uid: 501,
    });
    expect(args).toEqual([
      "7",
      "/Applications/My App.app",
      "/t/n.app",
      "/Applications/My App.app.old",
      "/t",
      "1",
      "501",
    ]);
    const admin = adminOsascriptArgs(args);
    expect(admin.slice(-10)).toEqual(["-c", SWAP_SCRIPT, "lares-update", ...args]);
    expect(isOsascriptCancel(new Error("execution error: User canceled. (-128)"))).toBe(true);
    expect(isOsascriptCancel(new Error("boom"))).toBe(false);
  });
});

describe("stageUpdate", () => {
  function setup(zipBytes: string, plist: string, sha?: string) {
    const root = tmp();
    const expected = sha ?? createHash("sha512").update(zipBytes).digest("base64");
    const deps = {
      tempRoot: path.join(root, "t"),
      bundleId: "app.lares",
      fetch: async () => new Response(zipBytes),
      run: async (_file: string, args: string[]) => {
        const out = args[3] as string;
        const app = path.join(out, "Lares.app", "Contents");
        mkdirSync(app, { recursive: true });
        writeFileSync(path.join(app, "Info.plist"), plist);
      },
    };
    const info = {
      files: [{ url: "Lares-1.0.0-mac.zip", sha512: expected, size: zipBytes.length }],
    };
    return { deps, info, root };
  }
  const plist = (id: string, version: string) =>
    `<key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleShortVersionString</key><string>${version}</string>`;

  it("stages a verified update and reports progress", async () => {
    const { deps, info } = setup("zipdata", plist("app.lares", "1.0.0"));
    const seen: number[] = [];
    const staged = await stageUpdate({ version: "1.0.0", info }, deps, (p) => seen.push(p));
    expect(staged.appPath.endsWith("Lares.app")).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
  });

  it("deletes the download and fails on a hash mismatch, wrong bundle or wrong version", async () => {
    for (const [sha, id, version] of [
      ["wrong", "app.lares", "1.0.0"],
      [undefined, "other.app", "1.0.0"],
      [undefined, "app.lares", "9.9.9"],
    ] as const) {
      const { deps, info } = setup("zipdata", plist(id, version), sha);
      await expect(stageUpdate({ version: "1.0.0", info }, deps, () => {})).rejects.toThrow(
        /signature/,
      );
      expect(existsSync(deps.tempRoot) ? readdirCount(deps.tempRoot) : 0).toBe(0);
    }
  });
});

function readdirCount(dir: string) {
  return execFileSync("ls", [dir]).toString().split("\n").filter(Boolean).length;
}

describe("swap script", () => {
  function fixture() {
    const root = tmp();
    const bin = path.join(root, "bin");
    mkdirSync(bin);
    for (const name of ["xattr", "open"]) {
      writeFileSync(
        path.join(bin, name),
        `#!/bin/bash\necho "${name} $*" >> "${root}/calls.log"\n`,
      );
      chmodSync(path.join(bin, name), 0o755);
    }
    const app = path.join(root, "Apps", "My App.app");
    const staged = path.join(root, "stage", "unpacked", "My App.app");
    mkdirSync(app, { recursive: true });
    mkdirSync(staged, { recursive: true });
    writeFileSync(path.join(app, "v"), "old");
    writeFileSync(path.join(staged, "v"), "new");
    const deadPid = execFileSync("bash", ["-c", "sleep 0 & echo $!; wait"]).toString().trim();
    const run = (newPath: string, relaunch = "1") => {
      try {
        execFileSync(
          "/bin/bash",
          swapCommand([
            deadPid,
            app,
            newPath,
            `${app}.old`,
            path.join(root, "stage"),
            relaunch,
            "0",
            bin,
          ]),
          {
            stdio: "pipe",
          },
        );
        return 0;
      } catch (error) {
        return (error as { status: number }).status;
      }
    };
    return { root, app, staged, run };
  }

  it("swaps the bundle, clears quarantine, relaunches and cleans up", () => {
    const { root, app, staged, run } = fixture();
    expect(run(staged)).toBe(0);
    expect(readFileSync(path.join(app, "v"), "utf8")).toBe("new");
    expect(existsSync(`${app}.old`)).toBe(false);
    expect(existsSync(path.join(root, "stage"))).toBe(false);
    const calls = readFileSync(path.join(root, "calls.log"), "utf8");
    expect(calls).toContain(`xattr -dr com.apple.quarantine ${app}`);
    expect(calls).toContain(`open ${app}`);
  });

  it("restores the old bundle when the new one cannot be moved and skips relaunch when asked", () => {
    const { root, app, run } = fixture();
    expect(run(path.join(root, "missing.app"), "0")).toBe(1);
    expect(readFileSync(path.join(app, "v"), "utf8")).toBe("old");
    expect(existsSync(`${app}.old`)).toBe(false);
    expect(existsSync(path.join(root, "calls.log"))).toBe(false);
  });
});
