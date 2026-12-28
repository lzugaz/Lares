import { Button, Group, SwipeActions } from "@expo/ui/swift-ui";
import { labelStyle, tint } from "@expo/ui/swift-ui/modifiers";
import { useLingui } from "@lingui/react/macro";
import { useContext } from "react";
import { PlatformColor } from "react-native";
import type { InboxRowAction } from "../../lib/inbox/inbox-swipe";
import { INBOX_ROW_ACTIONS, inboxRowActions } from "../../lib/inbox/inbox-swipe";
import { iosAtLeast } from "../../lib/native/native-controls";
import { NativeListRowContext } from "../native/native-list-row";
import { NativeRowContent } from "../native/native-row";
import { InboxSwipeContent } from "./inbox-swipe-content.ios";
import type { InboxSwipeRowProps } from "./inbox-swipe-row";

/** A chat row of the inbox's native list, with its swipe actions. */
export function InboxSwipeRow({
  unread,
  pinned,
  notifyOnFinish,
  onAction,
  children,
}: InboxSwipeRowProps) {
  const { i18n } = useLingui();
  const nativeRow = useContext(NativeListRowContext);
  const actions = inboxRowActions({ unread, pinned, notifyOnFinish });
  if (!nativeRow) return children;
  const swipeButton = (action: InboxRowAction) => (
    <Button
      key={action}
      label={i18n._(INBOX_ROW_ACTIONS[action].label)}
      systemImage={INBOX_ROW_ACTIONS[action].systemImage}
      modifiers={[
        labelStyle("iconOnly"),
        ...(action === actions.leading ? [tint(PlatformColor("systemBlue"))] : []),
      ]}
      onPress={() => onAction(action)}
    />
  );
  // iOS 26 draws round actions, which need their own gesture; older iOS keeps the system's.
  if (iosAtLeast(26))
    return (
      <Group modifiers={nativeRow.modifiers}>
        <NativeRowContent width={nativeRow.width}>
          <InboxSwipeContent actions={actions} onAction={onAction}>
            {children}
          </InboxSwipeContent>
        </NativeRowContent>
      </Group>
    );
  return (
    <SwipeActions modifiers={nativeRow.modifiers}>
      <NativeRowContent width={nativeRow.width}>{children}</NativeRowContent>
      <SwipeActions.Actions edge="leading">{swipeButton(actions.leading)}</SwipeActions.Actions>
      <SwipeActions.Actions edge="trailing">
        {actions.trailing.map(swipeButton)}
      </SwipeActions.Actions>
    </SwipeActions>
  );
}
