import { Host, List } from "@expo/ui/swift-ui";
import type { ViewModifier } from "@expo/ui/swift-ui/modifiers";
import { ignoreSafeArea, listStyle } from "@expo/ui/swift-ui/modifiers";
import type { ReactNode, Ref } from "react";
import type { ColorValue } from "react-native";
import { useFloatingHeaderInset } from "../../lib/layout/floating-header";
import { useResolvedAppearance } from "../../lib/native/native";

/**
 * A SwiftUI list (inset grouped by default) filling a screen under the floating header.
 *
 * The header's height comes from navigation, not from the hosting view's safe area, which can be
 * stale after a text size change and put the first row under the close button and title. So the
 * list ignores the top and bottom safe area and the first section starts with a spacer of the
 * header's height (`useInsetListEdges`), inside the scroll content so rows still scroll under
 * the header. The side safe area stays, so rows keep clear of side bars and the iPhone Duo outer
 * display's status bar.
 */
export function NativeInsetList({
  hostRef,
  variant = "insetGrouped",
  modifiers = [],
  background,
  seedColor,
  children,
}: {
  /** The hosting view, for native calls that act on the list inside it. */
  hostRef?: Ref<unknown>;
  variant?: "insetGrouped" | "plain";
  modifiers?: ViewModifier[];
  background?: ColorValue;
  seedColor?: ColorValue;
  children: ReactNode;
}) {
  const headerInset = useFloatingHeaderInset();
  const scheme = useResolvedAppearance();
  return (
    <Host
      ref={hostRef}
      // Rebuilt when the appearance changes, so no row keeps the other theme's colours.
      key={scheme}
      style={{ flex: 1, backgroundColor: background }}
      colorScheme={scheme}
      seedColor={seedColor}
    >
      <List
        modifiers={[
          listStyle(variant),
          ...(headerInset > 0 ? [ignoreSafeArea({ regions: "container", edges: "vertical" })] : []),
          ...modifiers,
        ]}
      >
        {children}
      </List>
    </Host>
  );
}
