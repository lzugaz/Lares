import { describe, expect, it, vi } from "vitest";
import { createWindowsInstallerStart, InstallerBlockedError } from "./windows-installer.js";

vi.mock("electron", () => ({ shell: {} }));

const FILE = "C:\\Users\\me\\AppData\\Local\\lares-updater\\pending\\Lares-Setup-0.2.0.exe";

describe("createWindowsInstallerStart", () => {
  it("starts the installer as an update, outside the app's own folder", async () => {
    const run = vi.fn(async () => undefined);
    const open = vi.fn(async () => "");
    await createWindowsInstallerStart({ run, open })(FILE);
    expect(run).toHaveBeenCalledExactlyOnceWith(
      FILE,
      ["--updated", "--force-run"],
      "C:\\Users\\me\\AppData\\Local\\lares-updater\\pending",
    );
    expect(open).not.toHaveBeenCalled();
  });

  it("opens it with Windows' own prompt when it may not simply run", async () => {
    const open = vi.fn(async () => "");
    const run = async () => Promise.reject(new Error("spawn EACCES"));
    await createWindowsInstallerStart({ run, open })(FILE);
    expect(open).toHaveBeenCalledExactlyOnceWith(FILE);
  });

  it("fails when Windows refuses that too, so the app is not closed for nothing", async () => {
    const start = createWindowsInstallerStart({
      run: async () => Promise.reject(new Error("spawn UNKNOWN")),
      open: async () => "This app has been blocked for your protection.",
    });
    await expect(start(FILE)).rejects.toBeInstanceOf(InstallerBlockedError);
  });
});
