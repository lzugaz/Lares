import type { NativeStackNavigationOptions } from "expo-router";
import { threadEdgeOptions } from "../../../lib/thread/scroll/thread-edges";
import type { ChatTitleParams } from "./chat-header-title";
import { ChatHeaderTitle } from "./chat-header-title";

/**
 * A chat's header as its route declares it when the screen is created, so the title sits at its
 * final place from the first frame of the push and is never re-laid out. The open chat feeds
 * the title its data.
 */
export function chatRouteHeader(route: {
  key?: string;
  params?: object;
}): NativeStackNavigationOptions {
  const params = (route.params ?? {}) as ChatTitleParams;
  return {
    headerTitleAlign: "center",
    ...threadEdgeOptions(),
    headerTitle: () => <ChatHeaderTitle routeKey={route.key ?? ""} params={params} />,
  };
}
