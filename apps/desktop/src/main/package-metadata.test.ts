import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const packageJson = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../../package.json"), "utf8"),
) as {
  productName?: string;
  build?: {
    productName?: string;
    dmg?: {
      window?: { width: number; height: number };
      contents?: { x: number; y: number; type?: string }[];
    };
    protocols?: { name: string; schemes: string[] }[];
    mac?: {
      identity?: string | null;
      notarize?: boolean;
      extendInfo?: Record<string, string>;
      extraResources?: { from: string; to: string }[];
    };
  };
};

describe("desktop package metadata", () => {
  it("shares the customer-facing name between Electron and electron-builder", () => {
    expect(packageJson.productName).toBe("Lares");
    expect(packageJson.build?.productName).toBeUndefined();
  });

  it("registers the lares:// protocol scheme for packaged installers", () => {
    expect(packageJson.build?.protocols).toContainEqual({
      name: "Lares",
      schemes: ["lares", "rakazo"],
    });
  });

  it("ships the macOS server bundle's address only when a release build wrote one", () => {
    expect(packageJson.build?.mac?.extraResources).toContainEqual({
      from: "build/server-bundle.json",
      to: "server-bundle.json",
    });
  });

  it("signs ad-hoc without notarization, since the Mac app ships without a developer account", () => {
    expect(packageJson.build?.mac?.identity).toBe("-");
    expect(packageJson.build?.mac?.notarize).toBe(false);
  });

  it("draws the disk image backdrop at the window size, with a sharp copy for Retina screens", () => {
    const window = packageJson.build?.dmg?.window;
    expect(window).toEqual({ width: 660, height: 400 });
    for (const [file, scale] of [
      ["background.png", 1],
      ["background@2x.png", 2],
    ] as const) {
      // A PNG's width and height are the two big-endian integers after its signature and IHDR tag.
      const header = readFileSync(path.resolve(import.meta.dirname, `../../assets/${file}`));
      expect([header.readUInt32BE(16), header.readUInt32BE(20)]).toEqual([
        660 * scale,
        400 * scale,
      ]);
    }
    // The two slots in the backdrop are centred on the icons Finder draws.
    expect(packageJson.build?.dmg?.contents?.map(({ x, y }) => [x, y])).toEqual([
      [170, 150],
      [490, 150],
    ]);
  });

  it.each(["es", "pl"])("ships a %s version of every macOS permission prompt", (locale) => {
    const strings = readFileSync(
      path.resolve(import.meta.dirname, `../../assets/${locale}.lproj/InfoPlist.strings`),
      "utf8",
    );
    const prompts = Object.keys(packageJson.build?.mac?.extendInfo ?? {}).filter((key) =>
      key.endsWith("UsageDescription"),
    );
    expect(prompts.length).toBeGreaterThan(0);
    for (const key of prompts) expect(strings, key).toMatch(new RegExp(`^"${key}" = ".+";$`, "m"));
    expect(packageJson.build?.mac?.extraResources).toContainEqual({
      from: `assets/${locale}.lproj`,
      to: `${locale}.lproj`,
    });
  });
});
