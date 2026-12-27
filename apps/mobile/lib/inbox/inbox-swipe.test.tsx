// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OpenSwipe } from "../../components/inbox/inbox-swipe-context";
import { InboxSwipeContext } from "../../components/inbox/inbox-swipe-context";
import type { InboxSwipeRowProps } from "../../components/inbox/inbox-swipe-row";
import { InboxSwipeRow } from "../../components/inbox/inbox-swipe-row.ios";
import { NativeListRowContext } from "../../components/native/native-list-row";
// Activates the language the row actions are translated into, as the app does at startup.
import "../i18n/i18n";
import type { InboxRowAction } from "./inbox-swipe";
import { chatTarget, inboxRowActionList, inboxRowActions } from "./inbox-swipe";

const swipe = vi.hoisted(() => ({
  touch: () => {},
  start: () => {},
  update: (_event: { translationX: number }) => {},
  end: (_event: { translationX: number }, _success: boolean) => {},
  measure: (_event: { nativeEvent: { layout: { width: number } } }) => {},
  foreground: () => ({ transform: [{ translateX: 0 }] }),
  actionStyles: [] as Array<
    () => {
      opacity: number;
      transform: Array<{ translateX: number } | { scale: number }>;
    }
  >,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios", Version: "27.1" },
  I18nManager: { isRTL: false },
  StyleSheet: { absoluteFill: {}, create: (styles: object) => styles },
  Pressable: () => null,
  PlatformColor: (name: string) => ({ semantic: [name] }),
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  View: ({
    children,
    style,
    onLayout,
  }: {
    children: ReactNode;
    style?: { width?: number };
    onLayout?: typeof swipe.measure;
  }) => {
    if (onLayout) swipe.measure = onLayout;
    return <div data-width={style?.width}>{children}</div>;
  },
}));
vi.mock("../native/native", () => ({
  native: { page: "page", fill: "fill" },
  useMobileTokens: () => ({ background: "page", muted: "muted", foreground: "ink" }),
  useResolvedAppearance: () => "light",
}));
vi.mock("../native/haptics", () => ({ hapticSelection: vi.fn() }));
vi.mock("react-native-gesture-handler", () => {
  const pan = {
    activeOffsetX: () => pan,
    failOffsetY: () => pan,
    maxPointers: () => pan,
    onBegin: (callback: typeof swipe.touch) => {
      swipe.touch = callback;
      return pan;
    },
    onStart: (callback: typeof swipe.start) => {
      swipe.start = callback;
      return pan;
    },
    onUpdate: (callback: typeof swipe.update) => {
      swipe.update = callback;
      return pan;
    },
    onEnd: (callback: typeof swipe.end) => {
      swipe.end = callback;
      return pan;
    },
  };
  return {
    Gesture: { Pan: () => pan },
    GestureDetector: ({ children }: { children: ReactNode }) => children,
  };
});
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children: ReactNode }) => children },
  useSharedValue: <T,>(initial: T) => useState(() => ({ value: initial }))[0],
  cancelAnimation: () => {},
  withTiming: (target: number, _config: undefined, done?: (finished: boolean) => void) => {
    done?.(true);
    return target;
  },
  useAnimatedStyle: (style: typeof swipe.foreground | (typeof swipe.actionStyles)[number]) => {
    const result = style();
    if ("opacity" in result) swipe.actionStyles.push(style as (typeof swipe.actionStyles)[number]);
    else swipe.foreground = style as typeof swipe.foreground;
    return result;
  },
}));
vi.mock("react-native-worklets", () => ({
  scheduleOnUI: (callback: () => void) => callback(),
  scheduleOnRN: <T extends unknown[]>(callback: (...args: T) => void, ...args: T) =>
    callback(...args),
}));
// SwiftUI views render as plain DOM so tests can read the row's structure.
// Tests load the shared module; the list rows are the iOS one.
vi.mock(
  "../../components/native/native-row",
  () => import("../../components/native/native-row.ios"),
);
vi.mock("@expo/ui/swift-ui", () => {
  const box =
    (name: string) =>
    ({ children }: { children?: ReactNode }) => <div data-ui={name}>{children}</div>;
  const ContextMenu = Object.assign(
    ({ children, modifiers }: { children?: ReactNode; modifiers?: unknown[] }) => (
      <div data-ui="ContextMenu" data-modifiers={JSON.stringify(modifiers ?? [])}>
        {children}
      </div>
    ),
    {
      Trigger: box("ContextMenu.Trigger"),
      Preview: box("ContextMenu.Preview"),
      Items: box("ContextMenu.Items"),
    },
  );
  return {
    Host: box("Host"),
    Group: ({
      children,
      modifiers,
    }: {
      children: ReactNode;
      modifiers: Array<{ name: string }>;
    }) => (
      <div
        data-ui="Group"
        data-row-modifiers={modifiers.map((modifier) => modifier.name).join(" ")}
      >
        {children}
      </div>
    ),
    List: box("List"),
    RNHostView: box("RNHostView"),
    VStack: box("VStack"),
    HStack: box("HStack"),
    ZStack: box("ZStack"),
    Circle: box("Circle"),
    Image: ({ systemName }: { systemName: string }) => <span data-symbol={systemName} />,
    Text: ({ children }: { children?: ReactNode }) => <span data-ui="Text">{children}</span>,
    Spacer: () => null,
    Divider: () => <hr />,
    ContextMenu,
    Menu: ({
      label,
      systemImage,
      children,
    }: {
      label: string;
      systemImage?: string;
      children: ReactNode;
    }) => (
      <div data-ui="Menu" data-label={label} data-image={systemImage}>
        {children}
      </div>
    ),
    Toggle: ({
      label,
      isOn,
      onIsOnChange,
    }: {
      label: string;
      isOn: boolean;
      onIsOnChange: (isOn: boolean) => void;
    }) => (
      <button
        type="button"
        data-ui="Toggle"
        data-label={label}
        data-on={String(isOn)}
        onClick={() => onIsOnChange(!isOn)}
      />
    ),
    Button: ({
      label,
      systemImage,
      role,
      modifiers,
      onPress,
      children,
    }: {
      label: string;
      systemImage?: string;
      role?: string;
      modifiers?: unknown[];
      onPress: () => void;
      children?: ReactNode;
    }) => (
      <button
        type="button"
        data-ui="Button"
        data-label={label}
        data-image={systemImage}
        data-role={role}
        data-modifiers={JSON.stringify(modifiers ?? [])}
        onClick={onPress}
      >
        {children}
      </button>
    ),
  };
});
vi.mock("@expo/ui/swift-ui/modifiers", () => {
  const modifier = (name: string) => (value: unknown) => ({ name, value });
  return {
    shapes: {
      circle: () => ({ shape: "circle" }),
      roundedRectangle: (value: unknown) => ({ shape: "roundedRectangle", value }),
      rectangle: () => ({ shape: "rectangle" }),
    },
    ...Object.fromEntries(
      [
        "accessibilityLabel",
        "background",
        "buttonStyle",
        "contentShape",
        "font",
        "foregroundStyle",
        "frame",
        "lineLimit",
        "listRowBackground",
        "listRowInsets",
        "listRowSeparator",
        "listStyle",
        "padding",
        "scrollContentBackground",
        "scrollDisabled",
      ].map((name) => [name, modifier(name)]),
    ),
  };
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  swipe.actionStyles = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("inbox row actions", () => {
  it.each([
    [{ unread: true, pinned: false }, "read", ["pin"]],
    [{ unread: false, pinned: true }, "unread", ["unpin"]],
    // Only a bot has notifications to silence.
    [{ unread: false, pinned: false, notifyOnFinish: true }, "unread", ["pin", "mute"]],
    [{ unread: true, pinned: true, notifyOnFinish: false }, "read", ["unpin", "unmute"]],
  ] as const)(
    "offers read state leading, then pin and mute trailing for %o",
    (chat, first, rest) => {
      expect(inboxRowActions(chat)).toEqual({ leading: first, trailing: rest });
      expect(inboxRowActionList(chat)).toEqual([first, ...rest]);
    },
  );

  it("targets bots and groups by their own id", () => {
    expect(chatTarget("bot", "b1")).toEqual({ botId: "b1" });
    expect(chatTarget("group", "g1")).toEqual({ groupId: "g1" });
  });
});

describe("iOS swipe row", () => {
  function render(props: Partial<InboxSwipeRowProps> = {}, width?: number) {
    const activeSwipe: { current: OpenSwipe | null } = { current: null };
    const onAction = vi.fn<(action: InboxRowAction) => void>();
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() =>
      root.render(
        <NativeListRowContext.Provider
          value={{ modifiers: [{ name: "listRowInsets" } as never], width }}
        >
          <InboxSwipeContext.Provider value={activeSwipe}>
            <InboxSwipeRow onAction={onAction} {...props}>
              <span>bot:1</span>
            </InboxSwipeRow>
          </InboxSwipeContext.Provider>
        </NativeListRowContext.Provider>,
      ),
    );
    return { container, activeSwipe, onAction, root };
  }

  it("offers native buttons for the revealed actions", () => {
    const { container, onAction, root } = render({ unread: true, pinned: true });
    act(() => swipe.start());
    const buttons = Array.from(container.querySelectorAll<HTMLElement>("button"));
    expect(
      buttons.map((button) => button.querySelector("[data-symbol]")?.getAttribute("data-symbol")),
    ).toEqual(["checkmark.message.fill", "pin.slash.fill"]);
    act(() => {
      for (const button of buttons) button.click();
    });
    expect(onAction.mock.calls).toEqual([["read"], ["unpin"]]);
    act(() => root.unmount());
  });

  it.each([
    [1, "read"],
    [-1, "pin"],
  ] as const)(
    "reveals the action while dragging in direction %s and commits a full swipe on release",
    (direction, action) => {
      const { onAction, root } = render({ unread: true, notifyOnFinish: true });
      swipe.measure({ nativeEvent: { layout: { width: 300 } } });

      act(() => {
        swipe.start();
        swipe.update({ translationX: direction * 19 });
      });
      const firstAction = swipe.actionStyles[direction === 1 ? 0 : 1]!;
      expect(swipe.foreground().transform).toEqual([{ translateX: direction * 19 }]);
      expect(firstAction().opacity).toBe(0);
      act(() => swipe.update({ translationX: direction * 24 }));
      expect(firstAction().opacity).toBe(1);
      expect(firstAction().transform[1]).toMatchObject({ scale: expect.closeTo(0.32) });
      act(() => swipe.update({ translationX: direction * 45 }));
      expect(firstAction().transform[1]).toMatchObject({ scale: expect.closeTo(0.63) });
      act(() => swipe.update({ translationX: direction * 70 }));
      expect(firstAction().transform[1]).toEqual({ scale: 1 });
      expect(swipe.actionStyles[2]!().opacity).toBe(0);

      act(() => swipe.update({ translationX: direction * 150 }));
      const restingWidth = direction === 1 ? 70 : 130;
      expect(Math.abs(swipe.foreground().transform[0]!.translateX)).toBeGreaterThan(restingWidth);
      expect(firstAction().transform[1]).toEqual({ scale: 1 });
      act(() => swipe.update({ translationX: direction * 190 }));
      expect(firstAction().transform[1]).toEqual({ scale: 1.2 });
      if (direction === -1) expect(swipe.actionStyles[2]!().opacity).toBeLessThan(1);
      act(() => swipe.update({ translationX: direction * 150 }));
      expect(firstAction().transform[1]).toEqual({ scale: 1 });
      if (direction === -1) expect(swipe.actionStyles[2]!().opacity).toBe(1);
      act(() => swipe.update({ translationX: direction * 190 }));
      expect(onAction).not.toHaveBeenCalled();
      act(() => swipe.end({ translationX: direction * 190 }, false));
      expect(onAction).not.toHaveBeenCalled();
      expect(swipe.foreground().transform).toEqual([{ translateX: 0 }]);

      act(() => {
        swipe.start();
        swipe.update({ translationX: direction * 190 });
        swipe.end({ translationX: direction * 190 }, true);
      });
      expect(onAction).toHaveBeenCalledExactlyOnceWith(action);
      act(() => root.unmount());
    },
  );

  it("stays closed when scrolling dismisses the row mid-swipe", () => {
    const { container, activeSwipe, onAction, root } = render();
    act(() => {
      swipe.start();
      swipe.update({ translationX: -45 });
    });
    expect(container.querySelector("button")).not.toBeNull();
    act(() => activeSwipe.current?.close());
    act(() => {
      swipe.update({ translationX: -65 });
      swipe.end({ translationX: -65 }, true);
    });
    expect(container.querySelector("button")).toBeNull();
    expect(swipe.foreground().transform).toEqual([{ translateX: 0 }]);
    expect(onAction).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("dismisses another row's swipe on touch before a pan starts", () => {
    const { activeSwipe, root } = render();
    const close = vi.fn(() => {
      activeSwipe.current = null;
    });
    activeSwipe.current = { id: "another-row", close };
    act(() => swipe.touch());
    expect(close).toHaveBeenCalledOnce();
    expect(activeSwipe.current).toBeNull();
    act(() => root.unmount());
  });

  it("joins the native inbox list as one of its rows, sized to its row", () => {
    const { container, root } = render({}, 300);
    // No list of its own: the row takes the list's row modifiers.
    expect(container.querySelector('[data-ui="List"]')).toBeNull();
    expect(container.querySelector<HTMLElement>('[data-ui="Group"]')?.dataset.rowModifiers).toBe(
      "listRowInsets",
    );
    // Hosted content takes the width the list lays the row out at.
    expect(container.querySelector("[data-width]")?.getAttribute("data-width")).toBe("300");
    act(() => root.unmount());
  });
});
