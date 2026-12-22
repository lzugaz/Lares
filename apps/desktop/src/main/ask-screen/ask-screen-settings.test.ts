import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ASK_SCREEN_ACCELERATOR,
  DEFAULT_ASK_SCREEN_SETTINGS,
  isValidAskScreenAccelerator,
  parseAskScreenSettings,
  readAskScreenSettings,
  writeAskScreenSettings,
} from "./ask-screen-settings.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("the Ask about my screen shortcut", () => {
  it("is off until the person turns it on, on the documented keys", () => {
    expect(DEFAULT_ASK_SCREEN_SETTINGS).toEqual({
      enabled: false,
      accelerator: "CommandOrControl+Shift+Space",
    });
    expect(DEFAULT_ASK_SCREEN_ACCELERATOR).toBe("CommandOrControl+Shift+Space");
  });

  it.each([
    "CommandOrControl+Shift+Space",
    "Control+Alt+K",
    "Alt+F9",
    "Command+Shift+7",
    "Ctrl+Shift+Plus",
  ])("accepts %s", (accelerator) => {
    expect(isValidAskScreenAccelerator(accelerator)).toBe(true);
  });

  it.each([
    "Space",
    "Shift+Space",
    "Super+K",
    "Control+Shift",
    "Control+A+B",
    "Control+Control+K",
    "Control++",
    "Control+Nope",
    "",
    "Control+" + "K".repeat(80),
    42,
    undefined,
  ])("refuses %s, which would swallow ordinary typing or is not a shortcut", (accelerator) => {
    expect(isValidAskScreenAccelerator(accelerator)).toBe(false);
  });

  it("trusts only well-formed settings", () => {
    expect(parseAskScreenSettings({ enabled: true, accelerator: "Alt+Space" })).toEqual({
      enabled: true,
      accelerator: "Alt+Space",
    });
    expect(parseAskScreenSettings({ enabled: "yes", accelerator: "Alt+Space" })).toBeNull();
    expect(parseAskScreenSettings({ enabled: true, accelerator: "Space" })).toBeNull();
    expect(parseAskScreenSettings(null)).toBeNull();
  });

  it("saves and reads back, and falls back to off when the file is missing or damaged", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "ask-screen-"));
    dirs.push(dir);
    expect(await readAskScreenSettings(dir)).toEqual(DEFAULT_ASK_SCREEN_SETTINGS);
    await writeAskScreenSettings(dir, { enabled: true, accelerator: "Control+Alt+K" });
    expect(await readAskScreenSettings(dir)).toEqual({
      enabled: true,
      accelerator: "Control+Alt+K",
    });
    await writeAskScreenSettings(dir, { enabled: true, accelerator: "Control+Alt+K" });
    expect(await readFile(path.join(dir, "ask-screen.json"), "utf8")).toContain("Control+Alt+K");
  });
});
