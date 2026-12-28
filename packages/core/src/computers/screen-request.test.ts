import { describe, expect, it } from "vitest";
import { matchScreenRequest } from "./screen-request.js";

const parts = (text: string) => matchScreenRequest(text, "win32");
const page = (url: string, browser?: string) => ({
  kind: "steps",
  steps: [{ kind: "url", url, ...(browser ? { browser } : {}), currentTab: true }],
  confirm: false,
});
const FIRST_VIDEO = { kind: "pick", what: "video", index: 0 };

describe("requests that need no model", () => {
  it("opens a page and picks from it", () => {
    for (const text of [
      "open up youtube and click on first video",
      "Hey, open YouTube. Click on the first video.",
      "open youtube then play the first video please",
    ])
      expect(parts(text), text).toEqual([page("https://www.youtube.com/"), FIRST_VIDEO]);
    expect(parts("click the third result")).toEqual([{ kind: "pick", what: "link", index: 2 }]);
  });

  it("searches the site that was named or just opened", () => {
    const cats = page("https://www.youtube.com/results?search_query=funny%20cats");
    for (const text of [
      "search youtube for funny cats",
      "search for funny cats on youtube",
      "open youtube and search for funny cats",
    ])
      expect(parts(text), text).toEqual([cats]);
    expect(parts("play funny cats on youtube")).toEqual([cats, FIRST_VIDEO]);
    expect(parts("open chrome and search youtube for funny cats")).toEqual([
      page("https://www.youtube.com/results?search_query=funny%20cats", "Google Chrome"),
    ]);
    expect(parts("google cheap flights to Lima")).toEqual([
      page("https://www.google.com/search?q=cheap%20flights%20to%20Lima"),
    ]);
  });

  it("takes commands for a terminal only when each starts with a known program", () => {
    expect(parts("open up vs code and run NPM install and then npm test")).toEqual([
      { kind: "steps", steps: [{ kind: "open", app: "vs code" }], confirm: false },
      { kind: "terminal", commands: ["npm install", "npm test"] },
    ]);
    expect(parts("open vs code and run these commands: git status, npm run dev")).toEqual([
      { kind: "steps", steps: [{ kind: "open", app: "vs code" }], confirm: false },
      { kind: "terminal", commands: ["git status", "npm run dev"] },
    ]);
    expect(parts("run the usual thing")).toBeNull();
  });

  it("clicks what is named, also when its name holds an and", () => {
    expect(parts("click sign in")).toEqual([{ kind: "click", label: "sign in" }]);
    expect(parts("click on the Terms and Conditions link")).toEqual([
      { kind: "click", label: "Terms and Conditions" },
    ]);
  });

  it("leaves everything it is not sure of to the model", () => {
    for (const text of [
      "open youtube and tell me what is trending",
      "click on it",
      "search for my flight",
      "find the mail from Ana and reply to it",
      "open vs code and fix the bug",
      "what does this say",
      "play it on youtube",
    ])
      expect(parts(text), text).toBeNull();
  });
});
