import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Redirect, Stack, useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ListViewToken } from "react-native";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChatRow } from "../components/inbox/chat-row";
import { InboxErrorState } from "../components/inbox/inbox-error-state";
import { InboxSwipeRow } from "../components/inbox/inbox-swipe-row";
import { NativeInboxList } from "../components/inbox/native-inbox-list";
import { GlassIconButton } from "../components/native/glass-icon-button";
import { NativeActionButton } from "../components/native/native-action-button";
import { LongPressMenu } from "../components/ui/long-press-menu";
import { currentApiBase } from "../lib/api/api";
import { selectSpace } from "../lib/api/api-server";
import { useRosterSignals, useSpaceChanges } from "../lib/api/roster-signals";
import { isPairedServer } from "../lib/api/server-pairing";
import {
  currentReadySessionGeneration,
  currentSessionGeneration,
  settledSessionToken,
  subscribeSessionGeneration,
} from "../lib/api/session";
import { signOut } from "../lib/auth/api-auth";
import { explicitSignInRoute } from "../lib/auth/auth-routing";
import { hasSignedInBefore, rememberSignedIn } from "../lib/auth/returning-user";
import { AvatarViewportScope, createAvatarViewport } from "../lib/bots/avatar-life";
import type { ChatListItem } from "../lib/inbox/chat-list";
import { chatList, searchChats } from "../lib/inbox/chat-list";
import { onInboxChanged } from "../lib/inbox/inbox-changes";
import { INBOX_ROW_ACTIONS, inboxRowActionList } from "../lib/inbox/inbox-swipe";
import { preloadChats } from "../lib/inbox/preload-chats";
import { loadSavedInbox } from "../lib/inbox/saved-chats";
import { useChatActions, withPendingChanges } from "../lib/inbox/use-chat-actions";
import { useInbox } from "../lib/inbox/use-inbox";
import { useInboxDay } from "../lib/inbox/use-inbox-day";
import { useLoadRetry } from "../lib/inbox/use-load-retry";
import { native, useResolvedAppearance, useThemedStyles } from "../lib/native/native";
import { iosAtLeast } from "../lib/native/native-controls";
import { useHeaderSearch } from "../lib/navigation/screen-header";
import { forgetAppBadge, syncInboxAppBadge, unreadChatCount } from "../lib/notifications/app-badge";
import { registerPushToken } from "../lib/notifications/push";
import { usePublishSearchInbox } from "../lib/search/use-publish-search-inbox";
import { confirmUnsentSendLoss } from "../lib/thread/send/unsent-send-warning";

const AVATAR_VIEWABILITY = { itemVisiblePercentThreshold: 1 };

export default function HomeRoute() {
  const generation = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const ready = useSyncExternalStore(subscribeSessionGeneration, currentReadySessionGeneration);
  return <Chats key={`${generation}:${ready}`} />;
}

function Chats() {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const appearance = useResolvedAppearance();
  const router = useRouter();
  const focused = useIsFocused();
  const day = useInboxDay();
  const {
    bots,
    setBots,
    groups,
    setGroups,
    spaces,
    setSpaces,
    setBotSections,
    me,
    setMe,
    error,
    inboxLoading,
    loadFailure,
    refreshing,
    badgeLoad,
    inboxLoaded,
    creatingFirstBot,
    loadBots,
    refreshBots,
  } = useInbox();
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [returningUser, setReturningUser] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void Promise.all([settledSessionToken(), hasSignedInBefore()]).then(([token, before]) => {
      // Sessions saved before this mark existed are recorded on their first open.
      if (token) void rememberSignedIn();
      setHasSession(Boolean(token));
      setReturningUser(before);
      setSessionLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (hasSession) void bestEffort("register for push", registerPushToken());
  }, [hasSession]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") forgetAppBadge();
    });
    return () => subscription.remove();
  }, []);

  // Show the chats saved on this device until the first live load replaces them.
  useEffect(() => {
    if (!hasSession) return;
    let cancelled = false;
    void loadSavedInbox().then((saved) => {
      if (cancelled || !saved || inboxLoaded.current) return;
      setBots(saved.bots);
      setBotSections(saved.botSections);
      setGroups(saved.groups);
      setSpaces(saved.spaces);
      setMe(saved.me);
    });
    return () => {
      cancelled = true;
    };
  }, [hasSession]);

  const shown = hasSession && focused;
  useRosterSignals(loadBots, shown);
  // A refused load is not retried: asking again would only be refused again.
  useLoadRetry(
    shown && (loadFailure?.kind === "offline" || loadFailure?.kind === "server"),
    loadBots,
  );
  useSpaceChanges("preferences", loadBots, shown);
  useEffect(() => onInboxChanged(() => void refreshBots().catch(() => undefined)), [refreshBots]);

  const { overrides: pending, run } = useChatActions(loadBots);
  const chatSpaces = useMemo(
    () =>
      me
        ? [{ id: me.spaceId, bots, groups }, ...spaces.filter((space) => space.id !== me.spaceId)]
        : [],
    [me, bots, groups, spaces],
  );
  // An opening chat takes its title and avatar from the list already on screen.
  usePublishSearchInbox(chatSpaces, me !== null);
  const items = useMemo(
    () => withPendingChanges(chatList(chatSpaces), pending),
    [chatSpaces, pending],
  );
  const rows = useMemo(() => searchChats(items, query), [items, query]);

  // The first chats listed open from a saved copy on their first tap.
  useEffect(() => {
    if (!inboxLoaded.current) return;
    void preloadChats(
      items.map((item) =>
        item.kind === "bot"
          ? { botId: item.chat.id, spaceId: item.spaceId }
          : { groupId: item.chat.id, spaceId: item.spaceId },
      ),
    );
  }, [items]);

  const badgeCount = me
    ? unreadChatCount([
        {
          bots: items.flatMap((item) => (item.kind === "bot" ? [item.chat] : [])),
          groups: items.flatMap((item) => (item.kind === "group" ? [item.chat] : [])),
        },
      ])
    : null;
  useEffect(() => {
    if (badgeCount === null || badgeLoad === null) return;
    void syncInboxAppBadge(badgeCount, badgeLoad.generation);
  }, [badgeCount, badgeLoad]);

  // Held from the tap, so a second tap before the screen changes opens nothing more.
  const opening = useRef(false);
  useEffect(() => {
    if (focused) opening.current = false;
  }, [focused]);
  const openChat = useCallback(
    async (item: ChatListItem) => {
      if (opening.current) return;
      opening.current = true;
      if (item.spaceId && !(await selectSpace(item.spaceId))) {
        opening.current = false;
        Alert.alert(t`Could not open the chat`, t`Try again.`);
        return;
      }
      router.push(
        item.kind === "bot"
          ? { pathname: "/thread", params: { botId: item.chat.id, name: item.chat.name } }
          : { pathname: "/group-thread", params: { groupId: item.chat.id, name: item.chat.name } },
      );
    },
    [router, t],
  );

  const signInAgain = useCallback(async () => {
    // Signing out deletes the unsent queue, which an expired session is most likely to hold.
    if (!(await confirmUnsentSendLoss("sign-out"))) return;
    // A rejected session cannot sign out on the server; clearing it here is what matters.
    await signOut().catch(() => undefined);
    router.replace("/sign-in");
    // The button said "Pair with computer" there, so open pairing over that screen.
    if (isPairedServer(currentApiBase())) router.push("/pair");
  }, [router]);

  useHeaderSearch({ placeholder: t`Search`, shown: hasSession, onChange: setQuery });

  const [avatarViewport] = useState(createAvatarViewport);
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ListViewToken[] }) =>
    avatarViewport.update(viewableItems.map((token) => token.key)),
  ).current;
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const renderItem = ({ item }: { item: ChatListItem }) => {
    const notifyOnFinish = item.kind === "bot" ? item.chat.notifyOnFinish : undefined;
    const row = (onLongPress?: () => void) => (
      <ChatRow
        item={item}
        day={day}
        onPress={(pressed) => void openChat(pressed)}
        onLongPress={onLongPress}
        onAction={(target, action) => void run(target, action)}
      />
    );
    if (Platform.OS === "ios") {
      return (
        <InboxSwipeRow
          unread={item.chat.unread}
          pinned={item.chat.pinned}
          notifyOnFinish={notifyOnFinish}
          onAction={(action) => void run(item, action)}
        >
          {row()}
        </InboxSwipeRow>
      );
    }
    const actions = inboxRowActionList({
      unread: item.chat.unread,
      pinned: item.chat.pinned,
      notifyOnFinish,
    });
    return (
      <LongPressMenu
        title={item.chat.name}
        actions={actions.map((action) => ({
          id: action,
          title: t(INBOX_ROW_ACTIONS[action].label),
        }))}
        onPressAction={({ nativeEvent }) => {
          const action = actions.find((name) => name === nativeEvent.event);
          if (action) void run(item, action);
        }}
      >
        {row}
      </LongPressMenu>
    );
  };

  if (!sessionLoaded) {
    return (
      <View style={[styles.screen, styles.centered]}>
        <ActivityIndicator color={native.secondaryLabel} />
      </View>
    );
  }
  if (!hasSession) return <Redirect href={returningUser ? explicitSignInRoute : "/sign-in"} />;

  // With nothing to show, the failure takes the screen; over saved chats it stays one line.
  const failed = items.length === 0 ? loadFailure : null;
  const notice = error ?? (failed ? null : (loadFailure?.message ?? null));
  const header = notice ? <Text style={styles.notice}>{notice}</Text> : null;
  const empty = failed ? (
    <InboxErrorState
      kind={failed.kind}
      message={failed.message}
      loading={inboxLoading && !refreshing}
      onRetry={() => void refreshBots()}
      onSignIn={() => void signInAgain()}
    />
  ) : !me || creatingFirstBot ? (
    <ActivityIndicator style={styles.empty} color={native.secondaryLabel} />
  ) : query ? (
    <Text style={styles.empty}>{t`No results`}</Text>
  ) : (
    <View style={styles.empty}>
      <NativeActionButton
        label={t`New chat`}
        fill={false}
        onPress={() => router.push("/new-chat")}
      />
    </View>
  );

  return (
    <View style={styles.screen}>
      <Stack.Screen options={headerButtons(router, t`Settings`, t`New chat`)} />
      <AvatarViewportScope viewport={avatarViewport}>
        {Platform.OS === "ios" ? (
          <NativeInboxList<ChatListItem>
            data={rows}
            keyExtractor={(item) => item.key}
            renderItem={renderItem}
            header={header}
            empty={empty}
            sideInsets={insets}
            width={width}
            avatarViewport={avatarViewport}
            onRefresh={() => refreshBots()}
          />
        ) : (
          <FlatList
            data={rows}
            keyExtractor={(item) => item.key}
            renderItem={renderItem}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={AVATAR_VIEWABILITY}
            indicatorStyle={appearance === "dark" ? "white" : "black"}
            keyboardShouldPersistTaps="handled"
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{
              flexGrow: 1,
              paddingLeft: insets.left,
              paddingRight: insets.right,
              paddingBottom: insets.bottom + 16,
            }}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={() => void refreshBots()} />
            }
            ListHeaderComponent={header ?? undefined}
            ListEmptyComponent={empty ?? undefined}
          />
        )}
      </AvatarViewportScope>
    </View>
  );
}

/** Settings on the leading side, the one plus button on the trailing side. */
function headerButtons(
  router: ReturnType<typeof useRouter>,
  settingsLabel: string,
  newLabel: string,
) {
  const openSettings = () => router.push("/settings");
  const newChat = () => router.push("/new-chat");
  return {
    title: t`Chats`,
    headerLeft: () => (
      <GlassIconButton
        accessibilityLabel={settingsLabel}
        ios="gearshape"
        android="settings-outline"
        onPress={openSettings}
      />
    ),
    headerRight: () => (
      <GlassIconButton accessibilityLabel={newLabel} ios="plus" android="add" onPress={newChat} />
    ),
    ...(iosAtLeast(26)
      ? {
          unstable_headerLeftItems: () => [
            {
              type: "button" as const,
              label: settingsLabel,
              accessibilityLabel: settingsLabel,
              icon: { type: "sfSymbol" as const, name: "gearshape" as const },
              onPress: openSettings,
            },
          ],
          unstable_headerRightItems: () => [
            {
              type: "button" as const,
              label: newLabel,
              accessibilityLabel: newLabel,
              icon: { type: "sfSymbol" as const, name: "plus" as const },
              onPress: newChat,
            },
          ],
        }
      : {}),
  };
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.page },
    centered: { alignItems: "center", justifyContent: "center" },
    empty: {
      alignItems: "center",
      alignSelf: "center",
      paddingTop: 48,
      color: native.secondaryLabel,
      fontSize: 17,
    },
    notice: { color: native.secondaryLabel, paddingHorizontal: 20, paddingVertical: 8 },
  });
}
