// @vitest-environment jsdom

import type { LaresDesktop } from "@lares/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WindowChrome } from "./WindowChrome";

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.laresDesktop;
  vi.unstubAllGlobals();
});

it("renders nothing in a browser", () => {
  act(() => root.render(<WindowChrome />));
  expect(host.childNodes).toHaveLength(0);
});

it("renders nothing with a native Windows frame", () => {
  window.laresDesktop = { platform: "win32", nativeWindowFrame: true } as LaresDesktop;
  act(() => root.render(<WindowChrome />));
  expect(host.childNodes).toHaveLength(0);
});

it("reserves 72px for the macOS traffic lights and forwards the class name", () => {
  window.laresDesktop = { platform: "darwin" } as LaresDesktop;
  act(() => root.render(<WindowChrome className="md:hidden" />));
  const spacer = host.querySelector<HTMLDivElement>('div.app-drag[aria-hidden="true"]');
  expect(spacer?.style.width).toBe("72px");
  expect(spacer?.classList).toContain("md:hidden");
});

it.each(["win32", "linux"])("renders three controls on frameless %s", (platform) => {
  window.laresDesktop = { platform } as LaresDesktop;
  act(() => root.render(<WindowChrome />));
  const buttons = [...host.querySelectorAll("button")];
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
    "Close",
    "Minimize",
    "Fullscreen",
  ]);
});
