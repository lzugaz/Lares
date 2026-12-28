// @vitest-environment jsdom

import type { Deferred } from "@lares/core/test-async";
import { deferred } from "@lares/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NewBot from "../../app/new-bot";
import { queryClient } from "../query/query";

const { router, createInboxBot, announce } = vi.hoisted(() => ({
  announce: vi.fn(),
  router: { back: vi.fn(), dismissTo: vi.fn(), push: vi.fn() },
  createInboxBot: vi.fn(),
}));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../api/api", () => ({
  currentApiBase: () => "http://api.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "http://api.test",
    sessionGeneration: 1,
    headers: {},
  }),
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));
vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));
vi.mock("../inbox/create-inbox-bot", () => ({ createInboxBot }));
vi.mock("../native/native", () => ({ native: {}, useThemedStyles: () => ({}) }));
vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useFocusEffect: () => undefined,
  useRouter: () => router,
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    View,
    ScrollView: View,
    StyleSheet: { create: <T,>(styles: T) => styles },
    AccessibilityInfo: { announceForAccessibility: announce },
    Text: ({
      children,
      accessibilityRole,
    }: {
      children?: ReactNode;
      accessibilityRole?: string;
    }) => <span role={accessibilityRole}>{children}</span>,
    TextInput: ({
      accessibilityLabel,
      value,
      onChangeText,
      editable,
    }: {
      accessibilityLabel: string;
      value: string;
      onChangeText: (value: string) => void;
      editable?: boolean;
    }) => (
      <input
        aria-label={accessibilityLabel}
        value={value}
        disabled={editable === false}
        onChange={(event) => onChangeText(event.target.value)}
      />
    ),
  };
});
vi.mock("../../components/bots/bot-avatar", () => ({ BotAvatar: () => null }));
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({
    label,
    onPress,
    disabled,
  }: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onPress} disabled={disabled}>
      {label}
    </button>
  ),
}));
// Cache updates reach the screen inside act instead of on a later timer.
notifyManager.setScheduler((callback) => callback());

let root: Root;
let container: HTMLDivElement;
let creating: Deferred<string>;
beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  root = createRoot(container);
  creating = deferred<string>();
  createInboxBot.mockImplementation(() => creating.promise);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function button(label: string) {
  return [...container.querySelectorAll("button")].find((item) => item.textContent === label);
}
async function fill(label: string, value: string) {
  await act(async () => {
    const input = container.querySelector(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function start() {
  await act(async () => root.render(<NewBot />));
  await fill("Name", "Scout");
}

it("creates once on a double tap, with the job as its description, and holds the form", async () => {
  await start();
  await fill("What is its job?", "  Watches prices  ");
  await act(async () => {
    button("Create")!.click();
    button("Create")!.click();
  });
  expect(createInboxBot).toHaveBeenCalledOnce();
  expect(createInboxBot.mock.calls[0]?.[0].input).toMatchObject({
    name: "Scout",
    description: "Watches prices",
  });
  expect(button("Creating…")?.disabled).toBe(true);
  expect(container.querySelector("input")!.disabled).toBe(true);
});

it("opens the new chat from the list", async () => {
  await start();
  await act(async () => button("Create")!.click());
  const [{ openChat }] = createInboxBot.mock.calls[0]!;
  openChat("/thread");
  expect(router.dismissTo).toHaveBeenCalledWith("/");
  expect(router.push).toHaveBeenCalledWith("/thread");
});

it("says where to add a model and stays on the screen", async () => {
  await start();
  await act(async () => button("Create")!.click());
  await act(async () => creating.resolve("needsModel"));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "Add a model in Lares on your computer first.",
  );
  expect(router.back).not.toHaveBeenCalled();
});

it("announces a failed create and offers Create again", async () => {
  await start();
  await act(async () => button("Create")!.click());
  await act(async () => creating.reject(new Error("Name taken")));
  expect(announce).toHaveBeenCalledExactlyOnceWith("Name taken");
  expect(button("Create")?.disabled).toBe(false);
});

it("closes when the account changed during the create", async () => {
  await start();
  await act(async () => button("Create")!.click());
  await act(async () => creating.resolve("stale"));
  expect(router.back).toHaveBeenCalledOnce();
});
