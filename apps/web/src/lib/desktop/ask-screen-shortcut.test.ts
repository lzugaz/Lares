import { describe, expect, it } from "vitest";
import { acceleratorFromKeyEvent, formatAccelerator } from "./ask-screen-shortcut";

const press = (
  code: string,
  mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {},
) => ({
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("choosing the Ask about my screen shortcut", () => {
  it("builds an accelerator from the keys pressed", () => {
    expect(
      acceleratorFromKeyEvent(press("Space", { metaKey: true, shiftKey: true }), "darwin"),
    ).toBe("Command+Shift+Space");
    expect(acceleratorFromKeyEvent(press("KeyK", { ctrlKey: true, altKey: true }), "win32")).toBe(
      "Control+Alt+K",
    );
    expect(acceleratorFromKeyEvent(press("Digit7", { ctrlKey: true }), "linux")).toBe("Control+7");
    expect(acceleratorFromKeyEvent(press("F9", { altKey: true }), "win32")).toBe("Alt+F9");
  });

  it("waits while only modifiers are down and refuses a key that would swallow typing", () => {
    expect(acceleratorFromKeyEvent(press("ShiftLeft", { shiftKey: true }), "darwin")).toBeNull();
    expect(acceleratorFromKeyEvent(press("Space"), "darwin")).toBeNull();
    expect(acceleratorFromKeyEvent(press("Space", { shiftKey: true }), "win32")).toBeNull();
    expect(acceleratorFromKeyEvent(press("KeyK", { metaKey: true }), "win32")).toBeNull();
  });

  it("shows the default the way each platform writes it", () => {
    expect(formatAccelerator("CommandOrControl+Shift+Space", "darwin")).toBe("⌘⇧Space");
    expect(formatAccelerator("CommandOrControl+Shift+Space", "win32")).toBe("Ctrl+Shift+Space");
  });
});
