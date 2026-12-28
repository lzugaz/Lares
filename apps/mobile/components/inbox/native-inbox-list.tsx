import type { ReactElement, ReactNode } from "react";
import type { AvatarViewport } from "../../lib/bots/avatar-life";

export type NativeInboxListProps<Item> = {
  data: readonly Item[];
  keyExtractor: (item: Item) => string;
  /** Each row makes its own native row, with its swipe actions. */
  renderItem: (info: { item: Item }) => ReactElement | null;
  header?: ReactNode;
  /** Shown in place of the rows while there are none. */
  empty?: ReactNode;
  /** Horizontal safe-area insets for the screen the list fills. */
  sideInsets: { left: number; right: number };
  /** The width of the screen the list fills; rows follow it when it changes. */
  width: number;
  avatarViewport: AvatarViewport;
  onRefresh: () => Promise<void>;
};

/** iOS only: other platforms use a FlatList. */
export function NativeInboxList<Item>(_props: NativeInboxListProps<Item>): ReactElement | null {
  return null;
}
