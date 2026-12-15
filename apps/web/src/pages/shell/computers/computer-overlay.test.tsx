// @vitest-environment jsdom

import type { Bot, ComputerStatus } from "@lares/contracts";
import { i18n } from "@lingui/core";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lares/ui-web", () => ({
  BotAvatar: () => null,
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => (
    <button type="button" {...props} />
  ),
  ToggleGroup: ({
    children,
    onValueChange,
  }: {
    children: ReactNode;
    onValueChange: (values: string[]) => void;
  }) => (
    // biome-ignore lint/a11y/noStaticElementInteractions: a test double for the toggle group.
    // biome-ignore lint/a11y/useKeyWithClickEvents: a test double for the toggle group.
    <div
      onClick={(event) => {
        const value = (event.target as HTMLElement).dataset.value;
        if (value) onValueChange([value]);
      }}
    >
      {children}
    </div>
  ),
  ToggleGroupItem: ({ value, children }: { value: string; children: ReactNode }) => (
    <button type="button" data-value={value}>
      {children}
    </button>
  ),
}));
vi.mock("../../../components/computers/code/ComputerCode", () => ({
  ComputerCode: ({ canEdit }: { canEdit: boolean }) => (
    <div data-testid="computer-code" data-can-edit={String(canEdit)} />
  ),
}));
vi.mock("../../../components/computers/SaveScreenshotButton", () => ({
  SaveScreenshotButton: ({ botId }: { botId: string }) => (
    <button type="button" data-testid="save-screenshot" data-bot={botId} />
  ),
}));
vi.mock("../../../components/teach/TeachCaptureOverlay", () => ({
  TeachCaptureOverlay: () => null,
}));
vi.mock("../../../components/teach/TeachComputerOverlay", () => ({
  TeachComputerOverlayControl: () => null,
}));
vi.mock("../../../components/teach/TeachRecordingChrome", () => ({
  TeachRecordingChrome: () => null,
  TeachStopButton: () => null,
}));

import { ComputerOverlay } from "./computer-overlay";

let container: HTMLDivElement;
let root: Root;

const bot = { id: "bot-1", name: "Ada", color: "ink", status: "idle" } as Bot;

function computer(state: ComputerStatus["state"]): ComputerStatus {
  return {
    botId: "bot-1",
    mode: "team",
    kind: "boat",
    state,
    controlHolder: "none",
    controlBotId: null,
    takeoverRequested: false,
    screenAvailable: false,
    screenWidth: 1280,
    screenHeight: 800,
    homeRevision: null,
    busyBotName: null,
    canUpdate: false,
    terminalAvailable: false,
  };
}

async function render(
  state: ComputerStatus["state"],
  onStart = vi.fn(),
  options: { hasControl?: boolean; shared?: boolean; error?: string; ownMachine?: boolean } = {},
) {
  await act(async () => {
    root.render(
      <ComputerOverlay
        bot={bot}
        computer={{
          ...computer(state),
          ...(options.shared ? { shared: true } : {}),
          ...(options.ownMachine ? { runsOnUserMachine: true } : {}),
        }}
        computerViewport={null}
        recordingSkill={null}
        teachBusy={false}
        hasControl={options.hasControl ?? false}
        composerRunning={false}
        sending={false}
        booting={false}
        sendError={null}
        embeddedScreenUrl={null}
        screenFrameRef={() => undefined}
        computerScreenError={options.error ?? null}
        computerBooting={null}
        onStopTeaching={() => undefined}
        onStopRun={() => undefined}
        onRelease={async () => undefined}
        onTakeControl={() => undefined}
        onStart={onStart}
        onRefreshTeaching={async () => undefined}
        onClose={() => undefined}
      />,
    );
  });
  return onStart;
}

function startButton() {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "Start");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("offers Start for a stopped computer instead of a bare label", async () => {
  const onStart = await render("stopped");
  expect(container.textContent).toContain("Computer is stopped");
  await act(async () => startButton()?.click());
  expect(onStart).toHaveBeenCalledOnce();
});

it("offers Start for an asleep computer", async () => {
  await render("suspended");
  expect(container.textContent).toContain("Computer is asleep");
  expect(startButton()).toBeDefined();
});

it("says sign-ins are shared while someone in a shared space has control", async () => {
  const note = () => container.querySelector('[data-testid="computer-shared-browser"]');
  await render("running", vi.fn(), { hasControl: true, shared: true });
  expect(note()?.textContent).toBe(
    "Sites you sign in to stay signed in for everyone in this space",
  );
  await render("running", vi.fn(), { hasControl: true });
  expect(note()).toBeNull();
  await render("running", vi.fn(), { shared: true });
  expect(note()).toBeNull();
});

it("offers to save a screenshot of a running computer, whatever its frame is doing", async () => {
  const save = () => container.querySelector<HTMLElement>('[data-testid="save-screenshot"]');
  await render("running");
  expect(save()?.dataset.bot).toBe("bot-1");
  await render("running", vi.fn(), { hasControl: true });
  expect(save()).not.toBeNull();
  await render("running", vi.fn(), { error: "The screen did not respond." });
  expect(save()).not.toBeNull();
  // Nothing to capture on a computer that is not running.
  await render("suspended");
  expect(save()).toBeNull();
  await render("stopped");
  expect(save()).toBeNull();
});

it("offers no screenshot of the user's own machine, which has no screen in the app", async () => {
  await render("running", vi.fn(), { ownMachine: true });
  expect(container.querySelector('[data-testid="save-screenshot"]')).toBeNull();
});

it("switches to the code view, which can edit only while the person controls a running computer", async () => {
  const code = () => container.querySelector<HTMLElement>('[data-testid="computer-code"]');
  const choose = (value: string) =>
    act(async () => container.querySelector<HTMLElement>(`[data-value="${value}"]`)?.click());
  await render("running", vi.fn(), { hasControl: true });
  expect(code()).toBeNull();
  await choose("code");
  expect(code()?.dataset.canEdit).toBe("true");
  await choose("screen");
  expect(code()).toBeNull();
  await render("running");
  await choose("code");
  expect(code()?.dataset.canEdit).toBe("false");
});

it("leaves code out for a bot on the user's own machine", async () => {
  await render("running", vi.fn(), { ownMachine: true });
  expect(container.querySelector('[data-value="code"]')).toBeNull();
});
