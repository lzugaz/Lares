import { BOT_COLOR_LIST, BOT_COLORS, LARES_AVATAR_STYLES } from "@rakazo/contracts";
import { botLookStyle, botLookWithStyle } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { chooseBotAvatar, pickLeastUsed } from "./bot-avatar-choice.js";

/** A repeatable stand-in for Math.random. */
function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe("pickLeastUsed", () => {
  it("only picks among the least-used options, and reaches each of them", () => {
    const random = seeded(1);
    const picks = new Set(
      Array.from({ length: 200 }, () =>
        pickLeastUsed(["a", "b", "c", "d"], ["a", "b", "b"], random),
      ),
    );
    expect(picks).toEqual(new Set(["c", "d"]));
  });
});

describe("chooseBotAvatar", () => {
  it("gives a new bot a Lares character and a cuid-shaped id", () => {
    const chosen = chooseBotAvatar([], undefined, { random: seeded(1), now: 0 });
    expect(chosen.id).toMatch(/^c[a-z0-9]{24}$/);
    expect(chosen.color).toMatch(/^#[0-9A-F]{6}::lares_[a-z]+$/i);
  });

  it("uses the character the user's other bots wear least", () => {
    const [last, ...used] = LARES_AVATAR_STYLES.toReversed();
    const existing = used.map((style, index) => ({
      id: `bot-${index}`,
      color: botLookWithStyle(BOT_COLORS[0]!, style),
    }));
    for (let seed = 1; seed <= 10; seed++) {
      const chosen = chooseBotAvatar(existing, undefined, { random: seeded(seed), now: 0 });
      expect(botLookStyle(chosen.color)).toBe(last);
    }
  });

  it("reads an earlier studio shape, a plain color and a picture as the character they draw", () => {
    // shape_5 reads as the blob; every other character has one bot, so the blob is the most used.
    const others = LARES_AVATAR_STYLES.filter((style) => style !== "blob");
    const existing = [
      { id: "shaped", color: "#8B5CF6::shape_5" },
      { id: "shaped-too", color: "#8B5CF6::shape_5" },
      { id: "photo", color: "data:image/png;base64,AAAA" },
      ...others.map((style, index) => ({
        id: `s-${index}`,
        color: botLookWithStyle("#8B5CF6", style),
      })),
    ];
    for (let seed = 1; seed <= 10; seed++) {
      const chosen = chooseBotAvatar(existing, undefined, { random: seeded(seed), now: 0 });
      expect(botLookStyle(chosen.color)).not.toBe("blob");
    }
  });

  it("uses the supplied preview id and keeps a full look from the caller", () => {
    const id = "c0123456789abcdef01234567";
    expect(chooseBotAvatar([], "#123456::lares_temple", { id })).toEqual({
      id,
      color: "#123456::lares_temple",
    });
  });

  it("keeps a color the caller chose and adds a character", () => {
    const chosen = chooseBotAvatar([], "#123456", { random: seeded(4), now: 0 });
    expect(chosen.color).toMatch(/^#123456::lares_[a-z]+$/);
  });

  it("counts a colour saved as its earlier value as the palette colour it shows", () => {
    const blue = BOT_COLOR_LIST.find((color) => color.id === "blue")!;
    const style = "blob";
    // Every colour but blue is used once; blue is used once through its earlier value.
    const existing = BOT_COLOR_LIST.map((color, index) => ({
      id: `bot-${index}`,
      color: botLookWithStyle(color.id === "blue" ? blue.previousHex! : color.hex, style),
    }));
    existing.push({ id: "bot-extra", color: botLookWithStyle(blue.hex, style) });
    const others = LARES_AVATAR_STYLES.filter((other) => other !== style);
    // Only the blob is used, so any pick lands on another character and the color tie decides.
    for (let seed = 1; seed <= 20; seed++) {
      const chosen = chooseBotAvatar(existing, undefined, { random: seeded(seed), now: 0 });
      expect(others).toContain(botLookStyle(chosen.color));
      expect(chosen.color.toUpperCase()).not.toContain(blue.hex);
    }
  });
});
