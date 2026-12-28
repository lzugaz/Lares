import { bestEffort } from "@lares/logging/best-effort";
import { useLingui } from "@lingui/react/macro";
import { useCallback, useState } from "react";
import { Alert } from "react-native";
import { currentApiBase, selectedSpaceId } from "../api/api";
import { currentSessionGeneration, loadSessionToken } from "../api/session";
import { errorText } from "../api/user-error";
import {
  afterChatNotifyChange,
  dismissThreadNotifications,
} from "../notifications/live-notifications";
import type { ChatListItem } from "./chat-list";
import { chatRpc } from "./chat-rpc";
import type { InboxRowAction } from "./inbox-swipe";
import { chatTarget } from "./inbox-swipe";

/** A swipe's change, shown at once and dropped when the reloaded list carries it. */
type Pending = { unread?: boolean; pinned?: boolean; notifyOnFinish?: boolean };

function changeFor(action: InboxRowAction): Pending {
  if (action === "read" || action === "unread") return { unread: action === "unread" };
  if (action === "pin" || action === "unpin") return { pinned: action === "pin" };
  return { notifyOnFinish: action === "unmute" };
}

export function withPendingChanges(
  items: ChatListItem[],
  pending: ReadonlyMap<string, Pending>,
): ChatListItem[] {
  if (pending.size === 0) return items;
  return items.map((item) => {
    const change = pending.get(item.key);
    return change ? ({ ...item, chat: { ...item.chat, ...change } } as ChatListItem) : item;
  });
}

/** Read state, pin and mute for one chat of the list. */
export function useChatActions(reload: () => Promise<unknown>) {
  const { t } = useLingui();
  const [overrides, setOverrides] = useState<ReadonlyMap<string, Pending>>(() => new Map());
  const run = useCallback(
    async (item: ChatListItem, action: InboxRowAction) => {
      const change = changeFor(action);
      const session = currentSessionGeneration();
      const spaceId = item.spaceId ?? selectedSpaceId() ?? undefined;
      const target = chatTarget(item.kind, item.chat.id);
      setOverrides((current) =>
        new Map(current).set(item.key, { ...current.get(item.key), ...change }),
      );
      try {
        if (action === "read" || action === "unread") {
          await chatRpc(
            spaceId,
            action === "unread" ? "threads/markUnread" : "threads/markRead",
            target,
          );
          if (action === "read") {
            await bestEffort(
              "Clear a read chat's notifications",
              dismissThreadNotifications(
                "threadId" in item.chat ? { threadId: item.chat.threadId } : target,
              ),
            );
          }
        } else {
          await chatRpc(spaceId, `${item.kind}s/update`, { ...target, ...change });
          if (change.notifyOnFinish !== undefined) {
            await afterChatNotifyChange(
              currentApiBase(),
              await loadSessionToken(),
              selectedSpaceId() ?? "",
              {
                botId: item.chat.id,
                threadId: "threadId" in item.chat ? item.chat.threadId : undefined,
                notify: change.notifyOnFinish,
              },
            );
          }
        }
        await reload();
      } catch (error) {
        // A change from a session that has since ended is dropped quietly.
        if (session === currentSessionGeneration())
          Alert.alert(t`Could not update chat`, errorText(error, t`Try again.`));
      } finally {
        setOverrides((current) => {
          const next = new Map(current);
          next.delete(item.key);
          return next;
        });
      }
    },
    [reload, t],
  );
  return { overrides, run };
}
