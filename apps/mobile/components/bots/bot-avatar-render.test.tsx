// @vitest-environment jsdom

import { laresAvatarArt } from "@rakazo/core";
import type { ColorTokens } from "@rakazo/ui-tokens";
import { tokensForAppearance } from "@rakazo/ui-tokens";
import type { ReactNode } from "react";
import { act, createElement, useRef } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvatarScreenFocus } from "../../lib/bots/avatar-life";
import type { BotAvatarProps } from "./bot-avatar";
import { BotAvatar } from "./bot-avatar";

const nativeProps = vi.hoisted(() => [] as Array<() => Record<string, unknown>>);
const mobileTokens = vi.hoisted(() => ({ current: undefined as ColorTokens | undefined }));
const nativeMotion = vi.hoisted(() => ({
  reduced: true,
  styles: [] as Array<() => { transform: unknown[] }>,
  timings: [] as number[],
}));

vi.mock("react-native", () => ({
  View: ({
    children,
    accessibilityLabel,
    style,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    style?: { borderColor?: string; backgroundColor?: string };
  }) =>
    createElement(
      "div",
      {
        "aria-label": accessibilityLabel,
        "data-border": style?.borderColor,
        "data-background": style?.backgroundColor,
      },
      children,
    ),
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
  Pressable: ({
    children,
    onPress,
    accessible,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessible?: boolean;
  }) =>
    createElement(
      "button",
      { type: "button", onClick: onPress, "data-accessible": String(accessible) },
      children,
    ),
  Image: ({ source }: { source: { uri: string } }) => createElement("img", { src: source.uri }),
}));

vi.mock("react-native-reanimated", () => {
  const passthrough = ({ children }: { children?: ReactNode }) =>
    createElement("div", null, children);
  return {
    default: {
      View: passthrough,
      createAnimatedComponent: (component: unknown) => component,
    },
    cancelAnimation: () => undefined,
    Easing: { linear: (value: number) => value, inOut: (value: unknown) => value, cubic: 0 },
    ReduceMotion: { Never: "never" },
    withSpring: (value: unknown) => value,
    useAnimatedProps: (sample: () => Record<string, unknown>) => {
      nativeProps.push(sample);
      return {};
    },
    useDerivedValue: (sample: () => unknown) => ({ value: sample() }),
    useAnimatedStyle: (sample: () => { transform: unknown[] }) => {
      nativeMotion.styles.push(sample);
      return {};
    },
    useReducedMotion: () => nativeMotion.reduced,
    useSharedValue: <T,>(value: T) => useRef({ value }).current,
    withRepeat: (value: unknown) => value,
    withTiming: (value: unknown, options?: { duration: number }) => {
      const duration = options?.duration ?? 0;
      nativeMotion.timings.push(duration);
      return value === 1 && duration > 0 && duration < 1000 ? 0.4 : value;
    },
  };
});

vi.mock("react-native-svg", () => {
  const element =
    (tag: string) =>
    ({
      children,
      ...props
    }: {
      children?: ReactNode;
      d?: string;
      fill?: string;
      stopColor?: string;
    }) =>
      createElement(
        tag,
        { "data-d": props.d, "data-fill": props.fill, "data-stop-color": props.stopColor },
        children,
      );
  return {
    default: element("svg"),
    Ellipse: element("ellipse"),
    G: element("g"),
    Path: element("path"),
    Rect: element("rect"),
    Defs: element("defs"),
    ClipPath: element("clipPath"),
    Mask: element("mask"),
    LinearGradient: element("linearGradient"),
    RadialGradient: element("radialGradient"),
    Stop: element("stop"),
  };
});

vi.mock("../native/native-symbol", () => ({
  NativeSymbol: ({ color }: { color: string }) => createElement("i", { "data-color": color }),
}));
vi.mock("../../lib/native/native", () => ({
  useMobileTokens: () =>
    mobileTokens.current ?? {
      background: "#FFF",
      foreground: "#141414",
      sidebar: "#F1F1F1",
      border: "#CCCCCC",
      workingDot: "#3FA266",
      secondary: "#7676801F",
    },
}));

describe("BotAvatar", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.unstubAllGlobals();
    nativeProps.length = 0;
    nativeMotion.reduced = true;
    nativeMotion.styles.length = 0;
    nativeMotion.timings.length = 0;
    mobileTokens.current = undefined;
  });

  function render(
    color: string,
    avatarSet?: "organic" | "rakazo",
    props: Partial<BotAvatarProps> = {},
    focused = true,
  ) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const avatar = (
      <BotAvatar color={color} avatarSet={avatarSet} identity="bot-1" size={42} {...props} />
    );
    act(() =>
      root?.render(
        focused ? (
          avatar
        ) : (
          <AvatarScreenFocus navigation={{ isFocused: () => false, addListener: () => () => {} }}>
            {avatar}
          </AvatarScreenFocus>
        ),
      ),
    );
    return container;
  }

  /** The body's own transform: the typing dots animate other styles. */
  const bodyTransform = () =>
    nativeMotion.styles.findLast((sample) => Array.isArray(sample().transform))!().transform;

  const restingTransform = [
    { translateX: 0 },
    { translateY: 0 },
    { rotate: "0deg" },
    { scaleX: 1 },
    { scaleY: 1 },
  ];

  const bodies = (view: HTMLElement) =>
    Array.from(view.querySelectorAll("path"), (path) => path.dataset.d);

  it("plays the shared native tap reactions", () => {
    nativeMotion.reduced = false;
    const view = render("#3EC5A8::lares_blob", undefined, { pokeable: true, motion: "running" });
    const button = view.querySelector("button");
    expect(button).not.toBeNull();
    expect(button!.dataset.accessible).toBe("false");
    const base = nativeMotion.timings.length;
    const taps = () => nativeMotion.timings.slice(base).filter((ms) => ms === 800 || ms === 700);
    act(() => button!.click());
    expect(taps()).toEqual([800]);
    expect(bodyTransform()).not.toEqual(restingTransform);
    act(() => button!.click());
    expect(taps()).toEqual([800, 700]);
  });

  it("settles an active tap when reduced motion becomes enabled", () => {
    nativeMotion.reduced = false;
    const view = render("#3EC5A8::lares_blob", undefined, { pokeable: true, motion: "running" });
    act(() => view.querySelector("button")!.click());
    nativeMotion.reduced = true;
    act(() =>
      root?.render(
        <BotAvatar
          color="#3EC5A8::lares_blob"
          identity="bot-1"
          size={42}
          status="running"
          pokeable
          motion="running"
        />,
      ),
    );
    expect(bodyTransform()).toEqual(restingTransform);
  });

  it.each(["reduced", "offscreen", "static"])("keeps tap motion still when %s", (condition) => {
    nativeMotion.reduced = condition === "reduced";
    const view = render(
      "#3EC5A8::lares_blob",
      undefined,
      { pokeable: true, motion: condition === "static" ? "static" : "running" },
      condition !== "offscreen",
    );
    const button = view.querySelector("button");
    expect(button).not.toBeNull();
    const base = nativeMotion.timings.length;
    act(() => button!.click());
    expect(nativeMotion.timings.slice(base).filter((ms) => ms === 800 || ms === 700)).toEqual([]);
  });

  it("draws a plain-colour bot as the Lares character its identity picks, with white pill eyes", () => {
    const view = render("#8B5CF6");
    expect(bodies(view).length).toBeGreaterThan(0);
    expect(Array.from(view.querySelectorAll("rect"), (eye) => eye.dataset.fill)).toEqual([
      "#FFFFFF",
      "#FFFFFF",
    ]);
    expect(view.querySelector("img")).toBeNull();
  });

  it("keeps a picture", () => {
    const view = render("data:image/png;base64,abc");
    expect(view.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,abc");
    expect(bodies(view)).toEqual([]);
  });

  it("draws the stored character", () => {
    const view = render("#8B5CF6::lares_column");
    expect(bodies(view)).toEqual(
      laresAvatarArt("column", "#A97EFE")
        .under.concat(laresAvatarArt("column", "#A97EFE").over)
        .map((layer) => layer.d),
    );
    expect(view.querySelectorAll("rect")).toHaveLength(2);
  });

  it("draws an earlier studio shape and the removed logo set as Lares characters", () => {
    const shape = render("#8B5CF6::shape_3");
    expect(bodies(shape)).toEqual(bodies(render("#8B5CF6::lares_column")));
    const logo = render("#8B5CF6", "rakazo");
    expect(bodies(logo)).toEqual(bodies(render("#8B5CF6::lares_centurion")));
  });

  it("keeps a custom picture when the stored set is the removed logo set", () => {
    const view = render("data:image/png;base64,abc", "rakazo");
    expect(view.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,abc");
    expect(bodies(view)).toEqual([]);
  });

  it("updates native eye props with numbers", () => {
    render("#3EC5A8::lares_blob");
    const updates = nativeProps.map((sample) => sample());
    expect(updates.filter((update) => "height" in update)).toHaveLength(2);
    expect(
      updates.every((update) =>
        Object.values(update).every((value) => typeof value !== "number" || Number.isFinite(value)),
      ),
    ).toBe(true);
  });

  it.each([
    ["light", "data:image/png;base64,abc"],
    ["dark", "data:image/png;base64,abc"],
    ["light", "#3EC5A8"],
    ["dark", "#3EC5A8"],
  ] as const)("draws the muted badge with the %s theme tokens for %s", (appearance, color) => {
    const tokens = tokensForAppearance(appearance);
    mobileTokens.current = tokens;
    const badge = render(color, undefined, { muted: true }).querySelector<HTMLElement>(
      '[aria-label="Notifications silenced"]',
    );
    // An opaque backing keeps the picture from showing through the translucent fill.
    expect(badge?.dataset).toMatchObject({
      border: tokens.background,
      background: tokens.background,
    });
    expect(badge?.querySelector<HTMLElement>("div")?.dataset.background).toBe(tokens.secondary);
    expect(badge?.querySelector("i")?.dataset.color).toBe(tokens.foreground);
  });
});
