import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { StoreDataProblem } from "./store-data.js";
import {
  bringDataOver,
  bringStoreDataBack,
  inUse,
  STORE_DATA_FOLDER,
  useDataFolder,
} from "./store-data.js";

let home: string;
let source: string;
let target: string;

function write(root: string, file: string, contents = file) {
  const full = path.join(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, contents);
}

/** Every file under a folder with its contents and modification time. */
function snapshot(root: string) {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .sort()
    .map((name) => {
      const info = statSync(path.join(root, name));
      return info.isFile()
        ? [name, readFileSync(path.join(root, name), "utf8"), info.mtimeMs]
        : [name];
    });
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "lares-store-")));
  source = path.join(home, "AppData", "Roaming", "Lares");
  target = path.join(home, STORE_DATA_FOLDER);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const KEPT = [
  "Local State",
  "desktop-setup.json",
  "stack/.env",
  "stack/desktop-stack-token",
  "devices/abc.json",
  "computers/bot/notes.txt",
  "computers/bot/Cache/the-bots-own-file",
  "computers/bot/logs/run.log",
  "computers/bot/lockfile",
  "Network/Cookies",
  "Partitions/mcp/Network/Cookies",
  "Local Storage/leveldb/000003.log",
];
const LEFT = [
  "lockfile",
  "Cache/data_0",
  "Code Cache/js/index",
  "GPUCache/data_0",
  "Crashpad/reports/x",
  "logs/main.log",
  "screen-driver/bin/agent-desktop.exe",
  "Partitions/mcp/Cache/data_0",
];

describe("bringing the normal app's data over", () => {
  it("copies the data, leaves caches and locks, and never changes the original", () => {
    for (const file of [...KEPT, ...LEFT]) write(source, file);
    const before = snapshot(source);
    expect(bringDataOver(source, target)).toBe("copied");
    for (const file of KEPT) expect(readFileSync(path.join(target, file), "utf8")).toBe(file);
    for (const file of LEFT) expect(existsSync(path.join(target, file)), file).toBe(false);
    expect(snapshot(source)).toEqual(before);
  });

  it("never overwrites an existing folder", () => {
    write(source, "stack/.env", "ENCRYPTION_KEY=old");
    write(target, "stack/.env", "ENCRYPTION_KEY=mine");
    expect(bringDataOver(source, target)).toBe("kept");
    expect(readFileSync(path.join(target, "stack/.env"), "utf8")).toBe("ENCRYPTION_KEY=mine");
    rmSync(path.join(target, "stack"), { recursive: true });
    expect(bringDataOver(source, target)).toBe("kept");
    expect(existsSync(path.join(target, "stack"))).toBe(false);
  });

  it("creates nothing when there is no normal app", () => {
    expect(bringDataOver(source, target)).toBe("fresh");
    expect(existsSync(target)).toBe(false);
  });

  it("leaves no half copy when a file cannot be read, and copies on the next start", () => {
    for (const file of KEPT) write(source, file);
    const held = (from: string, to: string) => {
      if (from.endsWith("Cookies")) throw Object.assign(new Error("held"), { code: "EBUSY" });
      copyFileSync(from, to);
    };
    expect(() => bringDataOver(source, target, held)).toThrow("held");
    expect(readdirSync(home)).toEqual(["AppData"]);
    expect(bringDataOver(source, target)).toBe("copied");
    expect(existsSync(path.join(target, "Network/Cookies"))).toBe(true);
  });

  it("removes a copy an earlier start never finished, but not one still being made", () => {
    write(source, "stack/.env");
    write(home, `${STORE_DATA_FOLDER}.copying-999999999/stack/.env`);
    write(home, `${STORE_DATA_FOLDER}.copying-${process.ppid}/stack/.env`);
    bringDataOver(source, target);
    expect(existsSync(`${target}.copying-999999999`)).toBe(false);
    expect(existsSync(`${target}.copying-${process.ppid}`)).toBe(true);
  });

  it.skipIf(process.platform === "win32")("points links inside the folder at the copy", () => {
    write(source, "computers/bot/real.txt");
    symlinkSync("real.txt", path.join(source, "computers/bot/link.txt"));
    bringDataOver(source, target);
    expect(readlinkSync(path.join(target, "computers/bot/link.txt"))).toBe(
      path.join(target, "computers/bot/real.txt"),
    );
  });
});

const STORE = { platform: "win32", store: true } as const;
const NORMAL = { platform: "win32", store: false } as const;

describe("the normal app after the Store copy", () => {
  it("takes the keys only the Store copy holds, keeping both folders", () => {
    write(source, "setup.json", "not set up");
    write(target, "stack/.env", "ENCRYPTION_KEY=store");
    const before = snapshot(target);
    const app = fakeApp();
    expect(useDataFolder(app, () => false, NORMAL)).toBeNull();
    expect(app.getPath("userData")).toBe(source);
    expect(readFileSync(path.join(source, "stack/.env"), "utf8")).toBe("ENCRYPTION_KEY=store");
    expect(existsSync(path.join(source, "setup.json"))).toBe(false);
    expect(readFileSync(path.join(`${source}.before-store-copy`, "setup.json"), "utf8")).toBe(
      "not set up",
    );
    expect(snapshot(target)).toEqual(before);
  });

  it("fills a folder that does not exist yet", () => {
    write(target, "stack/.env");
    mkdirSync(path.dirname(source), { recursive: true });
    expect(bringStoreDataBack(target, source)).toBe("copied");
    expect(readdirSync(path.dirname(source))).toEqual(["Lares"]);
  });

  it("changes nothing when it has keys of its own, or the Store copy has none", () => {
    write(source, "stack/.env", "ENCRYPTION_KEY=mine");
    write(target, "stack/.env", "ENCRYPTION_KEY=store");
    expect(bringStoreDataBack(target, source)).toBe("kept");
    expect(readFileSync(path.join(source, "stack/.env"), "utf8")).toBe("ENCRYPTION_KEY=mine");
    rmSync(path.join(target, "stack"), { recursive: true });
    rmSync(path.join(source, "stack"), { recursive: true });
    expect(bringStoreDataBack(target, source)).toBe("kept");
    expect(existsSync(path.join(source, "stack"))).toBe(false);
  });

  it("leaves its folder as it was when the copy fails", () => {
    write(source, "setup.json");
    write(target, "stack/.env");
    const fail = () => {
      throw new Error("disk full");
    };
    expect(() => bringStoreDataBack(target, source, fail)).toThrow("disk full");
    expect(readdirSync(path.dirname(source))).toEqual(["Lares"]);
    expect(readdirSync(source)).toEqual(["setup.json"]);
  });

  it("waits while the Store copy is open", () => {
    write(target, "stack/.env");
    const app = fakeApp();
    expect(useDataFolder(app, (dir) => dir === target, NORMAL)).toBe("other-copy-open");
    expect(app.getPath("userData")).not.toBe(source);
    expect(existsSync(source)).toBe(false);
    rmSync(app.getPath("userData"), { recursive: true });
  });

  it("leaves other systems and development runs alone", () => {
    write(target, "stack/.env");
    const held = () => true;
    expect(useDataFolder(fakeApp(), held, { platform: "darwin", store: false })).toBeNull();
    expect(useDataFolder({ ...fakeApp(), isPackaged: false }, held, NORMAL)).toBeNull();
  });
});

function fakeApp() {
  const paths: Record<string, string> = { home, userData: source };
  return {
    isPackaged: true,
    commandLine: { hasSwitch: () => false },
    getPath: (name: "home" | "userData") => paths[name]!,
    setPath: (name: "userData", value: string) => {
      paths[name] = value;
    },
  };
}

describe("the Store build's data folder", () => {
  it("is outside AppData and holds the copied data", () => {
    write(source, "stack/.env");
    const app = fakeApp();
    expect(useDataFolder(app, () => false, STORE)).toBeNull();
    expect(app.getPath("userData")).toBe(target);
    expect(existsSync(path.join(target, "stack/.env"))).toBe(true);
  });

  it.each<[StoreDataProblem, boolean]>([
    ["other-copy-open", true],
    ["copy-failed", false],
  ])("creates no data folder on %s", (problem, held) => {
    if (problem === "copy-failed") write(path.dirname(source), path.basename(source));
    else write(source, "stack/.env");
    const app = fakeApp();
    expect(useDataFolder(app, () => held, STORE)).toBe(problem);
    expect(app.getPath("userData")).not.toBe(source);
    expect(app.getPath("userData")).not.toBe(target);
    expect(existsSync(target)).toBe(false);
    rmSync(app.getPath("userData"), { recursive: true });
  });

  it("knows a folder is in use when its lock file cannot be opened", () => {
    expect(inUse(source)).toBe(false);
    write(source, "lockfile");
    expect(inUse(source)).toBe(false);
    expect(
      inUse(source, () => {
        throw Object.assign(new Error("held"), { code: "EBUSY" });
      }),
    ).toBe(true);
  });
});
