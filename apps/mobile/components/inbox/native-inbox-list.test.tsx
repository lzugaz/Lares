// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, useContext } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NativeListRowContext } from "../native/native-list-row";
import { NativeInboxList } from "./native-inbox-list.ios";

type Modifier = { name: string; value: unknown };

const swift = vi.hoisted(() => ({
  geometry: [] as Array<(frame: { width: number }) => void>,
  safeArea: { bottom: 0, left: 0, right: 0 },
}));

// Tests load the shared module; the list rows are the iOS one.
vi.mock("../native/native-row", () => import("../native/native-row.ios"));
vi.mock("@expo/ui/swift-ui", () => {
  const box =
    (name: string) =>
    ({ children, modifiers }: { children?: ReactNode; modifiers?: Modifier[] }) => (
      <div
        data-ui={name}
        data-modifiers={(modifiers ?? []).map((modifier) => modifier.name).join(" ")}
      >
        {children}
      </div>
    );
  return {
    Group: box("Group"),
    Host: box("Host"),
    List: box("List"),
    RNHostView: box("RNHostView"),
    Rectangle: box("Rectangle"),
    Spacer: box("Spacer"),
  };
});
vi.mock("@expo/ui/swift-ui/modifiers", () => {
  const modifier = (name: string) => (value: unknown) => {
    if (name === "onGeometryChange")
      swift.geometry.push(value as (frame: { width: number }) => void);
    return { name, value };
  };
  return Object.fromEntries(
    [
      "foregroundStyle",
      "frame",
      "ignoreSafeArea",
      "listRowBackground",
      "listRowInsets",
      "listRowSeparator",
      "listSectionMargins",
      "listStyle",
      "onAppear",
      "onDisappear",
      "onGeometryChange",
      "onScrollPhaseChange",
      "refreshable",
      "scrollContentBackground",
    ].map((name) => [name, modifier(name)]),
  );
});
vi.mock("react-native", () => ({
  findNodeHandle: () => 1,
  View: ({ children, style }: { children?: ReactNode; style?: { width?: number } }) => (
    <div data-ui="View" data-width={style?.width}>
      {children}
    </div>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => swift.safeArea,
}));
vi.mock("../../lib/layout/floating-header", () => ({
  useFloatingHeaderInset: () => 0,
  useTopBarInset: () => 0,
}));
vi.mock("../../lib/native/native", () => ({
  native: { page: "page" },
  useResolvedAppearance: () => "light",
}));
vi.mock("../../lib/native/native-controls", () => ({ iosAtLeast: () => true }));
type Item = { key: string };

/** A chat row as the native list sees it: it reads the row context the list gives it. */
function Row({ item }: { item: Item }) {
  const row = useContext(NativeListRowContext);
  const modifiers = row?.modifiers as unknown as Modifier[] | undefined;
  const insets = modifiers?.find((modifier) => modifier.name === "listRowInsets")?.value as
    | { trailing: number }
    | undefined;
  return (
    <span
      data-row={item.key}
      data-native={modifiers?.map((modifier) => modifier.name).join(" ") ?? ""}
      data-trailing={insets?.trailing}
      data-width={row?.width}
    />
  );
}

let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  swift.geometry = [];
  swift.safeArea = { bottom: 0, left: 0, right: 0 };
  container = document.createElement("div");
});
afterEach(() => vi.unstubAllGlobals());

function render(
  data: Item[],
  extra: {
    empty?: ReactNode;
    header?: ReactNode;
    viewport?: { update: () => void; subscribe: () => () => void; has: (key: string) => boolean };
    width?: number;
  } = {},
) {
  const root = createRoot(container);
  act(() =>
    root.render(
      <NativeInboxList<Item>
        data={data}
        keyExtractor={(item) => item.key}
        renderItem={({ item }) => <Row item={item} />}
        header={extra.header}
        empty={extra.empty}
        sideInsets={{ left: 8, right: 8 }}
        width={extra.width ?? 378}
        avatarViewport={
          (extra.viewport ?? {
            update: vi.fn(),
            subscribe: () => () => {},
            has: () => false,
          }) as never
        }
        onRefresh={async () => undefined}
      />,
    ),
  );
  // The list draws rows once it has measured the width a row gets.
  act(() => swift.geometry.at(-1)?.({ width: 362 }));
  return root;
}

it("puts chat rows in the list as rows with the width the list measures", () => {
  const root = render([{ key: "bot:1" }]);
  const chat = container.querySelector<HTMLElement>('[data-row="bot:1"]')!;
  expect(chat.dataset.native).toBe(
    "listRowInsets listRowSeparator listRowBackground onAppear onDisappear",
  );
  expect(chat.closest('[data-ui="RNHostView"]')).toBeNull();
  expect(chat.dataset.width).toBe("362");
  act(() => root.unmount());
});

it.each([
  { resize: "divider drag", before: 378, after: 578, chatInset: 0, beforeRow: 378, afterRow: 578 },
  {
    resize: "rotation with a side status area",
    before: 317,
    after: 309,
    chatInset: 72,
    beforeRow: 317,
    afterRow: 309,
  },
  {
    resize: "rotation with a wide sidebar",
    before: 880,
    after: 840,
    chatInset: 48,
    beforeRow: 720,
    afterRow: 720,
  },
])("fits the sidebar after $resize with the measured spacer offscreen", (scenario) => {
  const { before, after, chatInset, beforeRow, afterRow } = scenario;
  const props = {
    data: [{ key: "bot:1" }],
    keyExtractor: (item: Item) => item.key,
    renderItem: ({ item }: { item: Item }) => <Row item={item} />,
    sideInsets: { left: 0, right: 0 },
    avatarViewport: { update: vi.fn(), subscribe: () => () => {}, has: () => false } as never,
    onRefresh: async () => undefined,
  };
  const root = createRoot(container);
  const row = () => container.querySelector<HTMLElement>('[data-row="bot:1"]')?.dataset;
  swift.safeArea.right = chatInset;
  act(() => root.render(<NativeInboxList<Item> {...props} width={before} />));
  act(() => swift.geometry.at(-1)?.({ width: beforeRow }));
  expect(row()?.trailing).toBe(String((before - beforeRow) / 2));

  swift.safeArea.right = 0;
  act(() => root.render(<NativeInboxList<Item> {...props} width={after} />));
  expect(row()?.width).toBe(String(afterRow));
  expect(row()?.trailing).toBe(String((after - afterRow) / 2));
  act(() => root.unmount());
});

it("shows the empty state only while there are no rows", () => {
  const root = render([], { empty: <span data-empty /> });
  expect(container.querySelector("[data-empty]")).not.toBeNull();
  act(() => root.unmount());
  const again = render([{ key: "bot:1" }], { empty: <span data-empty /> });
  expect(container.querySelector("[data-empty]")).toBeNull();
  act(() => again.unmount());
});

it("draws no rows until it knows a row's width, so none keeps a wrong first layout", () => {
  const root = createRoot(container);
  act(() =>
    root.render(
      <NativeInboxList<Item>
        data={[{ key: "bot:1" }]}
        keyExtractor={(item) => item.key}
        renderItem={({ item }) => <Row item={item} />}
        sideInsets={{ left: 0, right: 0 }}
        width={362}
        avatarViewport={{ update: vi.fn(), subscribe: () => () => {}, has: () => false } as never}
        onRefresh={async () => undefined}
      />,
    ),
  );
  expect(container.querySelector('[data-row="bot:1"]')).toBeNull();
  act(() => swift.geometry.at(-1)?.({ width: 362 }));
  expect(container.querySelector('[data-row="bot:1"]')).not.toBeNull();
  act(() => root.unmount());
});
