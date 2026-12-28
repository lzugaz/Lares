import type { ReactElement } from "react";
import type { InboxRowAction } from "../../lib/inbox/inbox-swipe";

export type InboxSwipeRowProps = {
  unread?: boolean;
  pinned?: boolean;
  /** Bots only; the server has no mute for groups. */
  notifyOnFinish?: boolean;
  onAction: (action: InboxRowAction) => void;
  children: ReactElement;
};

/** Swipe actions are iOS list behaviour; other platforms offer them on long press. */
export function InboxSwipeRow({ children }: InboxSwipeRowProps) {
  return children;
}
