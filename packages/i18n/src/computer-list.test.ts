import { describe, expect, it } from "vitest";
import { computerListTargets } from "./computer-list.js";

describe("computerListTargets", () => {
  it("lists the Team Computer once, then each bot's own", () => {
    expect(
      computerListTargets([
        { id: "a", name: "Ada", computerMode: "dedicated" },
        { id: "b", name: "Bo", computerMode: "team" },
        { id: "c", name: "Cy", computerMode: "team" },
      ]),
    ).toEqual([
      { botId: "b", mode: "team", botNames: ["Bo", "Cy"] },
      { botId: "a", mode: "dedicated", botNames: ["Ada"] },
    ]);
  });
});
