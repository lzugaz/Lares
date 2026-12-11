import { describe, expect, it } from "vitest";
import { DEFAULT_BOT_AVATAR_COLOR } from "../avatars/bot-avatar-colors.js";
import { laresStyleForIdentity } from "../avatars/lares-avatar-art.js";
import {
  botLookState,
  botLookStyle,
  botLookWithColor,
  botLookWithStyle,
  newBotLook,
  newBotLookInput,
} from "./bot-look.js";

describe("newBotLook", () => {
  it("reserves a valid id and starts with a Lares character", () => {
    for (let index = 0; index < 50; index++) {
      const look = newBotLook();
      expect(look.id).toMatch(/^c[a-z0-9]{24}$/);
      expect(look.color).toMatch(/^#[0-9A-F]{6}::lares_[a-z]+$/i);
    }
  });

  it("sends the preview's id and look through creation", () => {
    const look = { id: "c".padEnd(25, "a"), color: "#2A92FE::lares_temple" };
    expect(newBotLookInput(look)).toEqual(look);
  });
});

describe("botLookState", () => {
  it("keeps the character when the color changes and the color when the character changes", () => {
    expect(botLookWithColor("#00C972::lares_column", "#FF781C")).toBe("#FF781C::lares_column");
    expect(botLookState(botLookWithStyle("#FF781C", "aureus"))).toEqual({
      photo: false,
      style: "aureus",
      color: "#FF781C",
    });
  });

  it("reads an earlier studio shape as the character that replaced it", () => {
    // compat-shim(after v0.23.0)
    expect(botLookStyle("#00C972::shape_3")).toBe("column");
    expect(botLookWithColor("#00C972::shape_3", "#FF781C")).toBe("#FF781C::lares_column");
  });

  it("takes a character from the id when none is saved, and the centurion for the removed logo set", () => {
    expect(botLookStyle("#00C972", "maya")).toBe(laresStyleForIdentity("maya"));
    // compat-shim(after v0.23.0)
    expect(botLookStyle("#00C972", "maya", "rakazo")).toBe("centurion");
    expect(botLookStyle("#00C972::lares_blob", "maya", "rakazo")).toBe("blob");
  });

  it("selects a color saved as its earlier value", () => {
    expect(botLookState("#8B5CF6").color).toBe("#A97EFE");
  });

  it("replaces a photo with a character", () => {
    const photo = "data:image/webp;base64,AAAA";
    expect(botLookState(photo, "maya")).toEqual({
      photo: true,
      style: laresStyleForIdentity("maya"),
      color: DEFAULT_BOT_AVATAR_COLOR,
    });
    expect(botLookWithColor(photo, "#2A92FE", "maya")).toBe(
      `#2A92FE::lares_${laresStyleForIdentity("maya")}`,
    );
  });
});
