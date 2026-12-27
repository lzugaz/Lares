import type { Bot, Group } from "@lares/contracts";
import { chatSnoozed, chatUserBubbleColors, hasChatRow } from "@lares/core";
import type { ReactNode } from "react";
import { useLayoutEffect, useMemo, useRef } from "react";
import type { ChatTarget } from "../../lib/query/query";

/** The chat the shell shows: the one the route names, or one to stand in for it. */
export function useActiveChat({
  botId,
  groupId,
  startChat,
  page,
  redirectKeepingOverlay,
  bots,
  groups,
  now,
}: {
  botId: string | undefined;
  groupId: string | undefined;
  /** The chat reopened from cache when the shell started. */
  startChat: ChatTarget | undefined;
  /** A workspace app in the chat's place, so no chat is open. */
  page: ReactNode;
  redirectKeepingOverlay: (path: string) => void;
  bots: Bot[];
  groups: Group[];
  now: number;
}) {
  const appOpen = Boolean(page);
  const inGroup = Boolean(groupId);
  // Until the route names the chat reopened from cache, that chat stands in for it.
  const lastChat = useRef<ChatTarget | undefined>(undefined);
  if (groupId) lastChat.current = { groupId };
  else if (botId) lastChat.current = { botId };
  const routeChat = appOpen || botId || groupId ? undefined : (lastChat.current ?? startChat);
  // Leaving an app for "/app" goes back to the chat that was open before it.
  useLayoutEffect(() => {
    const last = lastChat.current;
    if (appOpen || botId || groupId || !last) return;
    redirectKeepingOverlay(last.groupId ? `/app/g/${last.groupId}` : `/app/${last.botId}`);
  }, [appOpen, botId, groupId]);
  const active =
    appOpen || inGroup || routeChat?.groupId
      ? undefined
      : (bots.find((b) => b.id === (botId ?? routeChat?.botId)) ??
        // With no chat named, open one that's in the list, not a snoozed one.
        bots.find((b) => hasChatRow(b) && !chatSnoozed(b, now)) ??
        bots[0]);
  const userBubble = useMemo(
    () => (active ? chatUserBubbleColors(active.color, active.id) : undefined),
    [active?.color, active?.id],
  );
  const activeGroup = groups.find((group) => group.id === groupId);
  const activeBotId = useRef<string | undefined>(inGroup ? undefined : active?.id);
  activeBotId.current = inGroup ? undefined : active?.id;
  const activeGroupId = useRef<string | undefined>(groupId);
  activeGroupId.current = groupId;
  return { inGroup, routeChat, active, activeGroup, activeBotId, activeGroupId, userBubble };
}
