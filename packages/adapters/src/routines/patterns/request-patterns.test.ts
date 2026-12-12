import { describe, expect, it } from "vitest";
import { findRequestPatterns, samePattern } from "./request-patterns.js";

const at = (day: number, hour = 6) => new Date(Date.UTC(2026, 10, day, hour));

describe("findRequestPatterns", () => {
  it("finds a request made three times on three days, with its usual hour", () => {
    const [pattern] = findRequestPatterns([
      { text: "chai shops open near me", at: at(2) },
      { text: "Which chai shop is open near me?", at: at(3) },
      { text: "chai shops near me open now", at: at(4) },
      { text: "what's the weather", at: at(4, 9) },
    ]);
    expect(pattern?.count).toBe(3);
    expect(pattern?.hour).toBe(6);
    expect(pattern?.signature).toContain("chai");
  });

  it("reads the usual weekday in the member's time zone", () => {
    const requests = [2, 9, 16].map((day) => ({ text: "weekly sales report", at: at(day, 1) }));
    expect(findRequestPatterns(requests, { timeZone: "UTC" })[0]?.weekday).toBe("Monday");
    expect(findRequestPatterns(requests, { timeZone: "America/Los_Angeles" })[0]?.weekday).toBe(
      "Sunday",
    );
  });

  it("needs three requests on three different days", () => {
    expect(
      findRequestPatterns([
        { text: "chai shops near me", at: at(2) },
        { text: "chai shops near me", at: at(3) },
      ]),
    ).toEqual([]);
    expect(
      findRequestPatterns([
        { text: "chai shops near me", at: at(2, 5) },
        { text: "chai shops near me", at: at(2, 6) },
        { text: "chai shops near me", at: at(2, 7) },
      ]),
    ).toEqual([]);
  });

  it("matches a pattern that overlaps an earlier proposal", () => {
    expect(samePattern(["chai", "near", "shop"], ["chai", "near", "open"])).toBe(true);
    expect(samePattern(["chai", "near", "shop"], ["report", "sales", "weekly"])).toBe(false);
  });
});
