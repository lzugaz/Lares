// @vitest-environment jsdom

import type { Space } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot as createReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceQueries } from "../../../lib/query/query";
import type { CreateBotDialogInput } from "./create-bot-dialog";

import { CreateBotDialog } from "./create-bot-dialog";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(
  onCreate: (input: CreateBotDialogInput) => Promise<void>,
  spaces: Space[] = [],
  currentSpaceId: string | null = spaces[0]?.id ?? null,
) {
  await act(async () => {
    root.render(
      <CreateBotDialog
        spaces={spaces}
        currentSpaceId={currentSpaceId}
        onCancel={() => undefined}
        onCreate={onCreate}
      />,
    );
  });
}

const twoSpaces = [
  { id: "space-a", name: "Alpha" },
  { id: "space-b", name: "Beta" },
] as Space[];

function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.getAttribute("aria-label") === name || element.textContent === name,
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

async function typeName(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Name your Bot"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

describe("CreateBotDialog", () => {
  it("keeps a member from creating a bot in a Space where only its owner can", async () => {
    queryClient.setQueryData(spaceQueries(null, "space-b").spacePolicy.get.queryKey(), {
      model: null,
      membersCreateBots: false,
      allowedTools: null,
      canEdit: false,
    });
    await render(async () => undefined, twoSpaces, "space-b");
    await typeName("Scout");
    expect(button("Create").disabled).toBe(true);
  });

  it("creates only once the name is not blank", async () => {
    const onCreate = vi.fn(async () => undefined);
    await render(onCreate);
    expect(button("Create").disabled).toBe(true);
    await typeName("   ");
    expect(button("Create").disabled).toBe(true);
    await typeName("  Scout  ");
    expect(button("Create").disabled).toBe(false);
  });

  it("creates with the id and Lares character its preview shows", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate);
    expect(document.querySelector('[role="tablist"]')).toBeNull();
    const shown = document.querySelector("[data-lares-style]")!.getAttribute("data-lares-style");
    await typeName("Scout");
    await click(button("Create"));
    const input = onCreate.mock.lastCall![0];
    expect(input.id).toMatch(/^c[a-z0-9]{24}$/);
    expect(input.color).toMatch(new RegExp(`^#[0-9A-F]{6}::lares_${shown}$`, "i"));
    expect(input).not.toHaveProperty("avatarSet");
    expect(input).not.toHaveProperty("avatarFamily");
  });

  it("keeps a chosen character and color through a failed create and retry", async () => {
    const onCreate = vi
      .fn(async (_input: CreateBotDialogInput) => undefined)
      .mockRejectedValueOnce(new Error("Try again"));
    await render(onCreate);
    await click(button("Shape 8"));
    await click(button("Color #00C972"));
    await typeName("Scout");
    await click(button("Create"));
    const first = onCreate.mock.lastCall![0];
    expect(first.color).toBe("#00C972::lares_temple");
    await click(button("Create"));
    expect(onCreate.mock.lastCall![0]).toEqual(first);
  });

  it("hides the space selector when the account has one space", async () => {
    await render(async () => undefined, [twoSpaces[0]!]);
    expect(document.querySelector('[data-testid="create-bot-space"]')).toBeNull();
  });

  it("offers a space selector and creates in the current space by default", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate, twoSpaces, "space-b");
    expect(document.querySelector('[data-testid="create-bot-space"]')?.textContent).toBe("Beta");
    await typeName("Scout");
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).not.toHaveProperty("spaceId");
  });

  it("shows the error and stays open when creating fails", async () => {
    await render(async () => {
      throw new Error("Bot limit reached");
    });
    await typeName("Scout");
    await click(button("Create"));
    expect(document.querySelector('[data-testid="create-bot-error"]')?.textContent).toBe(
      "Bot limit reached",
    );
    expect(document.querySelector('[data-testid="create-bot-dialog"]')).not.toBeNull();
  });
});

let queryClient: QueryClient;

/** Saves need a query client; each root gets its own. */
function createRoot(container: Element) {
  const root = createReactRoot(container);
  queryClient = new QueryClient();
  return {
    render: (node: ReactNode) =>
      root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>),
    unmount: () => root.unmount(),
  };
}
