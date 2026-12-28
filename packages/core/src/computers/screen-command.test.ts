import { describe, expect, it } from "vitest";
import {
  afterLeadingCommand,
  leadingScreenCommand,
  matchScreenCommand,
  namesKnownSite,
  screenKeyNeedsConfirm,
  screenWebAddress,
} from "./screen-command.js";

const steps = (text: string, platform: "darwin" | "win32" = "win32") =>
  matchScreenCommand(text, platform)?.steps;
const chrome = { kind: "open", app: "Google Chrome" };
const newTab = { kind: "key", key: "t", modifiers: ["ctrl"], inBrowser: "open" };

describe("plain screen commands", () => {
  it("opens a browser and a new tab, however it is joined", () => {
    for (const text of [
      "open up google chrome and open new tab",
      "Open up Google Chrome and open new tab.",
      "please open chrome, then open a new tab",
      "open Chrome, open a new tab",
      "open a new tab in Chrome",
      "can you open google chrome and then open another tab please",
      "Um, okay. So I want you to open Chrome and open a new tab.",
    ])
      expect(steps(text), text).toEqual([chrome, newTab]);
    expect(steps("open chrome and open new tab", "darwin")).toEqual([
      chrome,
      { kind: "key", key: "t", modifiers: ["cmd"], inBrowser: "open" },
    ]);
  });

  it("keeps tab commands for a browser, however they are said", () => {
    for (const text of [
      "open up a new tab",
      "open me a new tab",
      "open a new tab for me",
      "open a new browser tab",
      "Mercury, open up a new tab",
      "Hey Mercury, new tab.",
    ])
      expect(steps(text), text).toEqual([newTab]);
    expect(steps("open a new Chrome tab")).toEqual([chrome, newTab]);
    for (const text of ["close the tab", "reopen the closed tab", "next tab", "reload"])
      expect(steps(text), text).toMatchObject([{ inBrowser: "only" }]);
    // An app that is not a browser was named, so the keys are for it.
    expect(steps("open Visual Studio Code and close the tab")?.[1]).not.toHaveProperty("inBrowser");
    for (const text of ["a new tab is nice", "open up a new tabloid"])
      expect(steps(text) ?? [], text).not.toContainEqual(newTab);
  });

  it("opens pages in the browser that was named", () => {
    expect(steps("go to youtube")).toEqual([
      { kind: "url", url: "https://www.youtube.com/", currentTab: true },
    ]);
    expect(steps("open github.com/lares")).toEqual([
      { kind: "url", url: "https://github.com/lares", currentTab: true },
    ]);
    const inChrome = [
      { kind: "url", url: "https://www.youtube.com/", browser: "Google Chrome", currentTab: true },
    ];
    expect(steps("open youtube in chrome")).toEqual(inChrome);
    // A new tab only where one was asked for.
    const [{ currentTab: _, ...inNewTab }] = inChrome as [(typeof inChrome)[number]];
    expect(steps("open chrome and open a new tab and go to youtube")).toEqual([inNewTab]);
    for (const words of ["open youtube in a new tab", "open a new tab and go to youtube"])
      expect(steps(words), words).toEqual([{ kind: "url", url: "https://www.youtube.com/" }]);
  });

  it("types what was said, word for word", () => {
    expect(steps("type salt and pepper, please pass it")).toEqual([
      { kind: "type", text: "salt and pepper, please pass it" },
    ]);
    expect(steps("type copy and paste")).toEqual([{ kind: "type", text: "copy and paste" }]);
    expect(steps("Type how are you?")).toEqual([{ kind: "type", text: "how are you?" }]);
    expect(steps("open notes and type see you soon!")).toEqual([
      { kind: "open", app: "notes" },
      { kind: "type", text: "see you soon!" },
    ]);
    expect(steps("Type hello.")).toEqual([{ kind: "type", text: "hello" }]);
    expect(steps("type see you right now")).toBeUndefined();
    expect(steps("type hello and press tab")).toEqual([
      { kind: "type", text: "hello" },
      { kind: "key", key: "tab" },
    ]);
  });

  it("knows shortcuts, scrolling and windows", () => {
    expect(steps("press ctrl + shift + t")).toEqual([
      { kind: "key", key: "t", modifiers: ["ctrl", "shift"] },
    ]);
    expect(steps("press down three times")).toEqual([{ kind: "key", key: "down", times: 3 }]);
    expect(steps("scroll down a lot")).toEqual([{ kind: "scroll", direction: "down", amount: 10 }]);
    expect(steps("close this window")).toEqual([{ kind: "window", action: "close" }]);
    expect(steps("open file explorer")).toEqual([{ kind: "open", app: "file explorer" }]);
    expect(steps("switch to Visual Studio Code")).toEqual([
      { kind: "open", app: "Visual Studio Code" },
    ]);
  });

  it("confirms keys that can send, delete or quit", () => {
    for (const text of [
      "press enter",
      "type yes and press enter",
      "press delete",
      "press backspace",
      "press cmd q",
      "press ctrl d",
      "press ctrl enter",
    ])
      expect(matchScreenCommand(text, "win32")?.confirm, text).toBe(true);
    for (const text of ["press escape", "close tab", "save", "press ctrl t", "type hello"])
      expect(matchScreenCommand(text, "win32")?.confirm, text).toBe(false);
    expect(screenKeyNeedsConfirm("Return")).toBe(true);
    expect(screenKeyNeedsConfirm("+")).toBe(true);
  });

  it("leaves everything unclear to the model", () => {
    for (const text of [
      "",
      "don't open chrome",
      "how do I open a new tab",
      "why did you close the tab",
      "open chrome and firefox",
      "open chrome and find cheap flights",
      "open settings and delete my account",
      "open the last file I worked on",
      "open an email to Sam",
      "open my document",
      "open readme.md",
      "open setup.sh",
      "open file:///etc/passwd",
      "open javascript:alert(1)",
      "open https://user:pass@example.com",
      "open C:\\Windows\\System32\\cmd.exe",
      "open ../secrets",
      "start music",
      "go to sleep",
      "go to the settings page",
      "scroll down to the comments",
      "type a reply to Sam",
      "type my password",
      "type something about the sea",
      "type hello in the search box",
      "press save",
      "press the send button",
      "press enter a hundred times",
      "close chrome",
      "copy the file to the desktop",
      "save as pdf",
      "send it",
      "right",
      "new tab groups are great",
      "abre google chrome y abre una pestaña nueva",
      "öffne google chrome",
      "ouvre un nouvel onglet",
      "打开谷歌浏览器",
      "open chrome\nand type rm -rf",
    ])
      expect(matchScreenCommand(text, "win32"), text).toBeNull();
  });

  it("accepts only plain web addresses", () => {
    expect(screenWebAddress("example.com/a?b=1")).toBe("https://example.com/a?b=1");
    for (const value of ["ms-settings:privacy", "data:text/html,x", "notes.txt", "localhost"])
      expect(screenWebAddress(value), value).toBeNull();
  });

  it("starts on the part of a longer request that plainly opens something", () => {
    const lead = leadingScreenCommand("Open up YouTube and click on the first video", "win32");
    expect(lead).toEqual({
      steps: [{ kind: "url", url: "https://www.youtube.com/", currentTab: true }],
      said: "Open up YouTube",
      rest: "click on the first video",
    });
    expect(
      leadingScreenCommand("open vs code, open a new tab and then run npm install", "win32"),
    ).toMatchObject({ said: "open vs code, open a new tab", rest: "run npm install" });
    for (const text of [
      "open youtube",
      "open youtube and",
      "find the mail from Ana and open it",
      "open my last file and read it",
      "press enter and tell me what happens",
    ])
      expect(leadingScreenCommand(text, "win32"), text).toBeNull();
  });

  it("finds what is left to do once the opening words were acted on", () => {
    expect(afterLeadingCommand("Open YouTube, and click the first video.", "open youtube")).toBe(
      "click the first video.",
    );
    expect(afterLeadingCommand("open youtube", "Open YouTube")).toBe("");
    // Recognition changed its mind, so the whole request counts.
    expect(afterLeadingCommand("open your tube and play it", "open youtube")).toBeNull();
  });

  it("knows a site by the name people say, never one that only contains it", () => {
    expect(namesKnownSite("play a song on YouTube", "www.youtube.com")).toBe(true);
    expect(namesKnownSite("play a song on YouTube", "youtube.example.com")).toBe(false);
    expect(namesKnownSite("play a song", "www.youtube.com")).toBe(false);
  });
});
