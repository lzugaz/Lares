import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {} }));

const { removeInstalledDownload, removeStaleStaging, updaterCacheName } = await import(
  "./update-leftovers.js"
);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "update-leftovers-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function pending(version: string, keepsOwnCopy = true) {
  const installer = path.join(dir, "pending", `Lares-Setup-${version}.exe`);
  await mkdir(path.dirname(installer), { recursive: true });
  await writeFile(installer, "installer");
  await writeFile(
    path.join(dir, "pending", "update-info.json"),
    JSON.stringify({ fileName: path.basename(installer) }),
  );
  if (keepsOwnCopy) await writeFile(path.join(dir, "installer.exe"), "installer");
  return installer;
}

describe("removeInstalledDownload", () => {
  it("removes the installer that already ran and keeps the copy partial downloads read", async () => {
    const installer = await pending("0.1.18");
    await removeInstalledDownload(dir, "0.1.18");
    expect(existsSync(installer)).toBe(false);
    expect(existsSync(path.join(dir, "installer.exe"))).toBe(true);
  });

  it("keeps a newer download waiting to install, and the only copy there is", async () => {
    const newer = await pending("0.1.19");
    await removeInstalledDownload(dir, "0.1.18");
    expect(existsSync(newer)).toBe(true);
    await rm(path.join(dir, "installer.exe"));
    const only = await pending("0.1.18", false);
    await removeInstalledDownload(dir, "0.1.18");
    expect(existsSync(only)).toBe(true);
  });
});

it("removes only old macOS staging folders", async () => {
  const old = path.join(dir, "lares-update-old");
  const fresh = path.join(dir, "lares-update-fresh");
  const other = path.join(dir, "something-else");
  for (const each of [old, fresh, other]) await mkdir(each);
  const yesterday = new Date(Date.now() - 24 * 60 * 60_000);
  for (const each of [old, other]) await utimes(each, yesterday, yesterday);
  await removeStaleStaging(dir, Date.now());
  expect([old, fresh, other].map((each) => existsSync(each))).toEqual([false, true, true]);
});

it("reads the download folder's name from the installed app", async () => {
  await writeFile(
    path.join(dir, "app-update.yml"),
    "owner: a\nupdaterCacheDirName: lares-updater\n",
  );
  expect(await updaterCacheName(dir)).toBe("lares-updater");
});
