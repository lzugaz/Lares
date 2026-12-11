// @vitest-environment jsdom

import { LARES_AVATAR_STYLES } from "@lares/contracts";
import { DEFAULT_BOT_AVATAR_COLOR } from "@lares/ui-web";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AvatarStudioPopover } from "./avatar-studio-popover";

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(value: string) => void>();

function Harness({ value: initial, avatarSet }: { value: string; avatarSet?: "rakazo" }) {
  const [value, setValue] = useState(initial);
  return (
    <AvatarStudioPopover
      value={value}
      identity="sample-bot"
      avatarSet={avatarSet}
      onChange={(next) => {
        changed(next);
        setValue(next);
      }}
    />
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as typeof window.matchMedia;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  changed.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
function button(name: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.getAttribute("aria-label") === name || node.textContent === name,
  );
  if (!found) throw new Error(`Missing button ${name}`);
  return found;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function render(value: string, avatarSet?: "rakazo") {
  await act(async () => root.render(<Harness value={value} avatarSet={avatarSet} />));
}

describe("Lares bot styles", () => {
  it("offers only Lares characters and no icon set", async () => {
    await render("#10B981");
    await click("Customize bot avatar");
    expect(document.querySelector('[role="tablist"] [aria-selected]')).not.toBeNull();
    expect(() => button("Original")).toThrow();
    expect(document.querySelectorAll("[data-lares-style][aria-pressed]")).toHaveLength(
      LARES_AVATAR_STYLES.length,
    );
    expect(changed).not.toHaveBeenCalled();
  });

  it("saves a picked character and keeps it while the color changes", async () => {
    await render("#8B5CF6");
    await click("Customize bot avatar");
    await click("Shape 7");
    expect(changed).toHaveBeenLastCalledWith("#A97EFE::lares_aureus");
    await click("Color #00C972");
    expect(changed).toHaveBeenLastCalledWith("#00C972::lares_aureus");
  });

  it("shows an earlier studio shape as the character that replaced it", async () => {
    await render("#8B5CF6::shape_2");
    await click("Customize bot avatar");
    expect(button("Shape 5").getAttribute("aria-pressed")).toBe("true");
  });

  it("replaces a photo with a character the user picks, and Reset restores a plain color", async () => {
    const photo = "data:image/png;base64,abc";
    await render(photo);
    await click("Customize bot avatar");
    expect(changed).not.toHaveBeenCalled();
    await click("Shape 3");
    expect(changed).toHaveBeenLastCalledWith(`${DEFAULT_BOT_AVATAR_COLOR}::lares_column`);
    await click("Reset");
    expect(changed).toHaveBeenLastCalledWith(DEFAULT_BOT_AVATAR_COLOR);
  });

  it("offers the extra palette", async () => {
    await render("#8B5CF6::lares_temple");
    await click("Customize bot avatar");
    await click("Color #C8693E");
    expect(changed).toHaveBeenLastCalledWith("#C8693E::lares_temple");
    expect(document.querySelector('input[type="color"]')).toBeNull();
  });
});
