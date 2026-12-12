import { describe, expect, it } from "vitest";
import { aboutMeEntries, withAboutMeEntry } from "./about-me.js";

describe("about me entries", () => {
  const content = "Goes by Al\n\nLives in Denver\n";

  it("lists filled lines at their real positions", () => {
    expect(aboutMeEntries(content)).toEqual([
      { line: 0, text: "Goes by Al" },
      { line: 2, text: "Lives in Denver" },
    ]);
  });

  it("replaces or removes one entry and refuses a position with none", () => {
    expect(withAboutMeEntry(content, 2, "Lives in Oslo")).toBe("Goes by Al\n\nLives in Oslo\n");
    expect(withAboutMeEntry(content, 0, null)).toBe("\nLives in Denver\n");
    expect(withAboutMeEntry(content, 1, "x")).toBeNull();
    expect(withAboutMeEntry(content, 9, null)).toBeNull();
  });
});
