import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { APP_ICONS } from "@rakazo/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appIconFile, createAppIconSetHandler, currentAppIcon, loadAppIcon } from "./app-icon.js";

let userData: string;

beforeEach(async () => {
  userData = await mkdtemp(path.join(tmpdir(), "rakazo-app-icon-"));
});

afterEach(async () => {
  await rm(userData, { recursive: true, force: true });
});

describe("app icon", () => {
  it("refuses an icon the app does not ship", async () => {
    for (const icon of ["../icon", "cap"]) {
      const apply = vi.fn();
      await expect(createAppIconSetHandler(userData, apply, vi.fn())(null, icon)).resolves.toBe(
        false,
      );
      expect(apply).not.toHaveBeenCalled();
    }
    await expect(loadAppIcon(userData)).resolves.toBe("default");
  });

  it("falls back to the original when a saved icon is no longer shipped", async () => {
    await writeFile(path.join(userData, "app-icon.txt"), "cap\n");
    await expect(loadAppIcon(userData)).resolves.toBe("default");
    expect(currentAppIcon()).toBe("default");
  });

  it("reports an icon that cannot be shown and keeps the saved one", async () => {
    const report = vi.fn();
    const apply = vi.fn(() => {
      throw new Error("bad icon file");
    });
    await expect(createAppIconSetHandler(userData, apply, report)(null, "default")).resolves.toBe(
      false,
    );
    expect(report).toHaveBeenCalled();
    await expect(loadAppIcon(userData)).resolves.toBe("default");
  });

  it("bundles every icon for each platform", () => {
    const dir = path.join(import.meta.dirname, "../../../assets/app-icons");
    for (const icon of APP_ICONS) {
      for (const platform of ["darwin", "win32"] as const) {
        expect(existsSync(appIconFile(dir, icon, platform)), `${icon} on ${platform}`).toBe(true);
      }
    }
  });
});
