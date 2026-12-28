import { useLingui } from "@lingui/react/macro";
import { useRoute } from "expo-router";
import { useLayoutEffect, useMemo } from "react";
import type { MobileBot } from "../../lib/api/mobile-types";
import { useScreenHeader } from "../../lib/navigation/screen-header";
import { threadEdgeOptions } from "../../lib/thread/scroll/thread-edges";
import type { ChatTitle } from "./header/chat-header-title";
import { publishChatTitle } from "./header/chat-header-title";

/** The chat's navigation header: its avatar and name. */
export function useThreadHeader({
  botId,
  displayName,
  titleBot,
  titleName,
  groupMembers,
  currentBotStatus,
  composingBots,
}: {
  botId?: string;
  displayName?: string;
  /** The chat's bot, or the inbox's copy of it until the chat's roster arrives. */
  titleBot?: ChatTitle["bot"];
  titleName?: string;
  groupMembers?: ChatTitle["members"];
  currentBotStatus?: MobileBot["status"];
  /** Bots writing reply text right now, comma-separated. */
  composingBots: string;
}) {
  const { t } = useLingui();
  useScreenHeader({ title: displayName || t`Thread` });
  // This screen's own route: its header title reads what this screen publishes, by key.
  const route = useRoute();

  // The route draws the title from the screen's first frame; the chat feeds it its own data.
  const titleComposing = Boolean(botId) && composingBots.split(",").includes(botId ?? "");
  useLayoutEffect(
    () =>
      publishChatTitle(route.key, {
        bot: titleBot,
        status: currentBotStatus,
        composing: titleComposing,
        name: titleName,
        members: groupMembers,
      }),
    [route.key, titleBot, currentBotStatus, titleComposing, titleName, groupMembers],
  );

  return useMemo(() => ({ headerTitleAlign: "center" as const, ...threadEdgeOptions() }), []);
}
