import { LARES_AVATAR_STYLES } from "@lares/contracts";
import { describe, expect, it } from "vitest";
import {
  LARES_AVATAR_STYLE_NAMES,
  laresAvatarArt,
  laresAvatarMarkup,
  laresAvatarSilhouette,
  laresStyleForIdentity,
  laresStyleTakesColor,
} from "./lares-avatar-art.js";

describe("Lares avatar art", () => {
  it.each([...LARES_AVATAR_STYLES, "lar" as const])(
    "draws %s as plain paths with two white pill eyes",
    (style) => {
      const art = laresAvatarArt(style, "#A8233D");
      expect(art.under.length).toBeGreaterThan(0);
      expect(art.eyes).toHaveLength(2);
      expect(art.eyes.every((eye) => eye.rx === eye.width / 2)).toBe(true);
      expect(art.eyeFill).toBe("#FFFFFF");
      expect(laresAvatarArt(style, "#FFFFFF").eyeFill).toBe(
        laresStyleTakesColor(style) && !["hooded", "temple", "aureus"].includes(style)
          ? "#2B2B33"
          : "#FFFFFF",
      );
      for (const layer of [...art.under, ...art.over]) {
        expect(layer.d).toMatch(/^M[-0-9.,A-Za-z\s]+$/);
        expect(layer.fill + layer.stroke).not.toMatch(/undefined|NaN/);
      }
      const markup = laresAvatarMarkup(style, "#A8233D");
      expect(markup).not.toMatch(/<script|javascript:|undefined|NaN/);
      expect(laresAvatarSilhouette(style).length).toBeGreaterThan(0);
      if (style !== "lar") expect(LARES_AVATAR_STYLE_NAMES[style]).toBeTruthy();
    },
  );

  it("tints every character with the bot's color, with an outline of a deeper shade", () => {
    const blob = laresAvatarArt("blob", "#FF781C").under[0]!;
    expect(blob.fill).toBe("#FF781C");
    expect(blob.stroke).not.toBe(blob.fill);
    for (const style of LARES_AVATAR_STYLES) {
      expect(laresStyleTakesColor(style)).toBe(true);
      const fills = (color: string) =>
        laresAvatarArt(style, color).under.map((layer) => layer.fill);
      expect(fills("#FF781C")).not.toEqual(fills("#2A92FE"));
    }
  });

  it("gives an identity the same character every time, spread across the set", () => {
    expect(laresStyleForIdentity("maya")).toBe(laresStyleForIdentity("maya"));
    const seen = new Set(
      Array.from({ length: 200 }, (_, index) => laresStyleForIdentity(`bot-${index}`)),
    );
    expect(seen.size).toBe(LARES_AVATAR_STYLES.length);
  });
});
