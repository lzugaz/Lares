import { describe, expect, it } from "vitest";
import { mobileBotAvatarPresentation } from "./bot-avatar.js";

describe("mobile bot avatar presentation", () => {
  it("keeps the stored character", () => {
    expect(mobileBotAvatarPresentation("#8B5CF6::lares_column")).toEqual({
      kind: "lares",
      color: "#A97EFE",
      style: "column",
    });
  });

  it("maps an earlier studio shape and the removed logo set onto Lares characters", () => {
    expect(mobileBotAvatarPresentation("#8B5CF6::shape_3")).toMatchObject({ style: "column" });
    expect(mobileBotAvatarPresentation("#8B5CF6", "bot", "rakazo")).toMatchObject({
      style: "centurion",
    });
  });

  it("draws a color saved as its earlier value as the current one", () => {
    expect(mobileBotAvatarPresentation("#8B5CF6::lares_blob")).toMatchObject({ color: "#A97EFE" });
    expect(mobileBotAvatarPresentation("#123456::lares_blob")).toMatchObject({ color: "#123456" });
  });

  it("treats data images as photos and remote URLs as a plain character", () => {
    expect(mobileBotAvatarPresentation("data:image/png;base64,abc")).toEqual({
      kind: "image",
      imageUrl: "data:image/png;base64,abc",
    });
    expect(mobileBotAvatarPresentation("https://evil.example/track.png", "bot").kind).toBe("lares");
  });
});
