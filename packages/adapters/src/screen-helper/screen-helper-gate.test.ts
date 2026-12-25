import { expect, it } from "vitest";
import { stepsNeedTap } from "./screen-helper-gate.js";

it("opens a site after reading the screen only when the person named that very site", () => {
  const needsTap = (asked: string, url: string) =>
    stepsNeedTap([{ kind: "url", url }], { asked, sawScreen: true });
  expect(needsTap("open flix.com for me", "https://www.flix.com/")).toBe(false);
  expect(needsTap("go to https://flix.com/new.", "https://flix.com/new")).toBe(false);
  expect(needsTap("open netflix.com", "https://flix.com/")).toBe(true);
  expect(needsTap("open flix.com.example.org", "https://flix.com/")).toBe(true);
});
