import {
  activeThreadRuns,
  buildComposerMentionOptions,
  chatUserBubbleColors,
  isRunWaitingOnUser,
  isRunWorking,
  liveActivityLine,
  liveActivityStep,
  liveMessageComposing,
  messageAuthorName,
  newClientId,
  newestPageCards,
  displayName as safeDisplayName,
  shownBotThreadId,
  workingModel,
  workingRoutineName,
} from "@lares/core";
import { imageSkipFailedLabel } from "@lares/i18n/image-skip";
import { activityStepLabel, idleActivityLabel } from "@lares/i18n/live-activity";
import { bestEffort } from "@lares/logging/best-effort";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, I18nManager, Platform, useWindowDimensions, View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLiveStream } from "../../lib/api/roster-signals";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import type { MobileArtifactTarget } from "../../lib/artifacts/artifact-open";
import { composerDraftScope } from "../../lib/composer/composer-draft";
import { readableGutters } from "../../lib/layout/adaptive-layout";
import {
  ThreadDockHeightContext,
  useContentBottomInset,
} from "../../lib/layout/content-bottom-inset";
import { useThemedStyles } from "../../lib/native/native";
import { NewestPageCards } from "../../lib/pages/page-card";
import { useChatOnScreen } from "../../lib/pages/page-card-detail";
import { useAppForeground } from "../../lib/platform/app-foreground";
import { rpcQuery, useSave } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { useInboxBot } from "../../lib/search/search-inbox";
import {
  THREAD_HEADER_PILL_BOTTOM_INSET,
  threadColumnPadding,
  threadHeaderClearance,
  threadHeaderFloats,
} from "../../lib/thread/scroll/thread-edges";
import { useThreadKeyboard } from "../../lib/thread/scroll/thread-keyboard";
import { useThreadListScroll } from "../../lib/thread/scroll/thread-list-scroll";
import {
  isOwnThreadMessage,
  latestArrivalMessage,
  latestThreadRowKey,
} from "../../lib/thread/scroll/thread-scroll";
import { useThreadAttachments } from "../../lib/thread/send/thread-attachments";
import { useThreadFeedback } from "../../lib/thread/send/thread-feedback";
import { useThreadSend } from "../../lib/thread/send/thread-send";
import { useThreadBots } from "../../lib/thread/thread-bots";
import { useThreadFocus } from "../../lib/thread/thread-focus";
import { useThreadSnapshot } from "../../lib/thread/thread-history";
import { botDisplayName } from "../../lib/thread/thread-message-text";
import { useThreadPaging } from "../../lib/thread/thread-paging";
import { useThreadRead } from "../../lib/thread/thread-read";
import { useThreadSelection } from "../../lib/thread/thread-selection";
import { threadGroupMembers } from "../../lib/thread/thread-snapshot";
import { useThreadSync } from "../../lib/thread/thread-sync";
import { useThreadTranscript } from "../../lib/thread/thread-transcript";
import { liveEndRunError } from "../../lib/thread/thread-window";
import { RunErrorSheet } from "../cards/run-error-sheet";
import { ThreadComposer } from "../composer/thread-composer";
import { SelectTextSheet } from "../messages/select-text-sheet";
import { FailedSendBubble } from "./failed-send-bubble";
import { createThreadHeaderStyles } from "./header/thread-header-styles";
import { useModelName } from "./model-name";
import { QuoteSheet } from "./quote-sheet";
import { SelectionBar } from "./selection-bar";
import { ThreadComposerDock } from "./thread-composer-dock";
import { ThreadEdgeFade } from "./thread-edge-fade";
import { ThreadErrorNotice, ThreadFetchErrorNotice } from "./thread-error-notice";
import { useThreadHeader } from "./thread-header";
import { LoadEarlierButton, ThreadWorkingFooter } from "./thread-list-controls";
import { ThreadMessageList } from "./thread-message-list";
import { useLatestRowActions, useThreadRows } from "./thread-rows";
import { useThreadRunError } from "./thread-run-error";

function isActiveStatus(status: string | undefined): boolean {
  return isRunWorking(status) || isRunWaitingOnUser(status);
}

/**
 * The chat screen. Hook order is effect order: the snapshot, scroll, sync and send hooks run their
 * effects at the positions the screen ran them before they were split out.
 */
export function Thread({ sessionEpoch, userId }: { sessionEpoch: number; userId: string }) {
  useChatOnScreen();
  const tokens = mobileTokens();
  const styles = useThemedStyles(createThreadHeaderStyles);
  const { t } = useLingui();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const router = useRouter();
  const windowWidth = useWindowDimensions().width;
  const nativeHeaderHeight = useHeaderHeight();
  const headerHeight = threadHeaderFloats() ? nativeHeaderHeight : 0;
  const headerClearance = threadHeaderClearance(headerHeight);
  const insets = useSafeAreaInsets();
  // An unfolded or tablet window keeps messages and the composer in a centred reading column.
  const columnInsets = readableGutters(windowWidth, {
    left: insets.left,
    right: insets.right,
  });
  const columnWidth = windowWidth - columnInsets.left - columnInsets.right;
  const columnPadding = useMemo(
    () => threadColumnPadding(columnInsets, I18nManager.isRTL),
    [columnInsets.left, columnInsets.right],
  );
  const {
    botId,
    groupId,
    name,
    messageId,
    threadId,
    readOnly: readOnlyParam,
  } = useLocalSearchParams<{
    botId?: string;
    groupId?: string;
    name?: string;
    messageId?: string;
    threadId?: string;
    readOnly?: string;
  }>();
  const readOnly = readOnlyParam === "1";
  const requestedThreadId = typeof threadId === "string" && threadId ? threadId : undefined;
  const inGroup = Boolean(groupId);
  useLiveStream(focused);
  const contentBottomInset = useContentBottomInset();
  // The composer floats over the list, which scrolls underneath; this keeps the newest message
  // clear of it. A read-only chat has no composer.
  const [dockHeight, setDockHeight] = useState(0);
  const activeDockHeight = useContext(ThreadDockHeightContext);
  useLayoutEffect(() => {
    if (!focused || !activeDockHeight) return;
    activeDockHeight.value = dockHeight;
    return () => {
      activeDockHeight.value = 0;
    };
  }, [activeDockHeight, dockHeight, focused]);
  const keyboard = useThreadKeyboard({ restoreOnFocus: Platform.OS === "android" });
  const keyboardPadding = useAnimatedStyle(() => ({
    paddingBottom: keyboard.height.value,
  }));
  const bottomInset = Math.max(dockHeight, readOnly ? contentBottomInset : 0);
  const activeBotId = useRef(botId);
  activeBotId.current = botId;
  const activeGroupId = useRef(groupId);
  activeGroupId.current = groupId;
  const {
    threadKey,
    activeThreadId,
    readVisit,
    readVisibleTarget,
    readBoundary,
    setReadBoundary,
    markedUnreadMessageId,
    markUnreadFrom,
    markReadIfVisible,
  } = useThreadRead({ botId, groupId, focused, readOnly });
  const markCaughtUp = () => setReadBoundary({ visit: readVisit.current.visit, seq: null });
  const artifactTarget: MobileArtifactTarget | undefined = groupId
    ? { groupId }
    : botId
      ? { botId }
      : undefined;
  // Refresh chat preferences and model availability on focus and when the app returns.
  const uploadConfig = useScreenQuery(rpcQuery("me")).data;
  const history = useThreadSnapshot(uploadConfig?.chatPreferences?.streamReplies);
  const { snap, composingBots, showingSaved } = history;
  const needsModel = uploadConfig?.needsModel;

  const { mentionBots, mentionGroups, rosterSource, refreshMentionBots, refreshMentionRoster } =
    useThreadBots({
      botId,
      groupId,
      name,
      activeBotId,
    });
  // Until the chat's own roster arrives, the bot as the inbox last loaded it.
  const inboxBot = useInboxBot(botId);
  const currentBot =
    botId && rosterSource ? mentionBots.find((bot) => bot.id === botId) : undefined;
  const chatThreadId = groupId
    ? undefined
    : ((rosterSource === "live" ? currentBot?.threadId : undefined) ??
      requestedThreadId ??
      (inboxBot && "threadId" in inboxBot ? inboxBot.threadId : undefined) ??
      currentBot?.threadId);
  // The bot's thread on screen; switching between its shared and private chats changes it.
  const shownThreadId = groupId ? undefined : shownBotThreadId(botId, snap, chatThreadId);
  const shownThreadIdRef = useRef(shownThreadId);
  shownThreadIdRef.current = shownThreadId;
  const draftScope = useMemo(
    () => composerDraftScope(userId, botId, groupId, shownThreadId),
    [userId, botId, groupId, shownThreadId],
  );
  const attachments = useThreadAttachments({ botId, groupId, readOnly, uploadConfig, draftScope });
  const echoed = useMemo(
    () =>
      snap && (snap.groupId ?? snap.botId) === threadKey
        ? new Set(
            snap.messages.flatMap((message) =>
              message.role === "user" && message.seq !== undefined ? [message.seq] : [],
            ),
          )
        : undefined,
    [snap, threadKey],
  );
  const feedback = useThreadFeedback(threadKey, newClientId, echoed);
  const { error, setError } = feedback;
  const [selectableText, setSelectableText] = useState<string | null>(null);
  const transcript = useThreadTranscript(snap?.messages, inGroup);
  const { reactionView, peerTranscript, setExpandedPeerMarkers } = transcript;
  const visibleMessages = transcript.visibleMessages;
  const selection = useThreadSelection({ threadKey, focused, messages: visibleMessages });
  const newestPages = useMemo(() => newestPageCards(visibleMessages), [visibleMessages]);
  const latestMessage = latestArrivalMessage(reactionView.visibleMessages, peerTranscript.markerOf);
  // The group's members in its order, once the chat or its group list has loaded them; the
  // title seats the inbox's copy until then.
  const groupMembers = threadGroupMembers(groupId, snap, mentionGroups);
  const composerMentionTargets = useMemo(
    () =>
      buildComposerMentionOptions({
        query: "",
        includeEveryone: inGroup,
        currentGroupId: groupId,
        groupMemberNames: groupMembers?.map((member) => member.name),
        groupMemberBotIds: groupMembers?.map((member) => member.botId),
        bots: mentionBots.map((bot) => ({
          id: bot.id,
          name: bot.name,
          color: bot.color,
          avatarSet: bot.avatarSet,
        })),
        groups: mentionGroups.map((group) => ({ id: group.id, name: group.name })),
        routines: [],
        connectors: [],
      }),
    [groupId, groupMembers, inGroup, mentionBots, mentionGroups],
  );
  const titleBot = currentBot ?? inboxBot;
  // Without a name yet (a notification can leave it out), the title shows a placeholder.
  const titleName = currentBot?.name ?? name ?? inboxBot?.name;
  const displayName = safeDisplayName(titleName, inGroup ? t`Group` : t`Bot`);
  const composerPrompt = displayName ? t`Message ${ph({ name: displayName })}` : t`Message…`;
  const notificationThreadId = snap?.threadId ?? requestedThreadId ?? currentBot?.threadId;
  activeThreadId.current = notificationThreadId;
  const currentBotStatus =
    snap && (!showingSaved || error)
      ? snap.run?.status
      : (titleBot?.threadStatus ?? snap?.run?.status);
  // Only reply text being written replaces the footer; earlier sentences above a tool call don't.
  const hasLiveProgress = visibleMessages.some(
    (message) => message.id.startsWith("progress:") && liveMessageComposing(message.blocks),
  );
  const activityLine = liveActivityLine(snap?.messages ?? []);
  const activityStep = liveActivityStep(snap?.messages ?? []);
  const workingRoutine = workingRoutineName(snap?.activeRuns ?? (snap?.run ? [snap.run] : []));
  const atWork = workingModel(
    activeThreadRuns(snap).filter((run) => isRunWorking(run.status)),
    snap?.messages ?? [],
  );
  const modelName = useModelName(Boolean(atWork));
  const userBubble = useMemo(
    () => (!inGroup && titleBot ? chatUserBubbleColors(titleBot.color, titleBot.id) : undefined),
    [inGroup, titleBot?.color, titleBot?.id],
  );
  const activeGroupBots = useMemo(() => {
    if (!inGroup) return [];
    const seen = new Set<string>();
    const active = snap?.activeRuns ?? (snap?.run ? [snap.run] : []);
    return active.flatMap((run) => {
      if (!run.botId || seen.has(run.botId) || !isActiveStatus(run.status)) return [];
      const member = snap?.members?.find((candidate) => candidate.botId === run.botId);
      if (!member) return [];
      seen.add(run.botId);
      return [{ ...member, status: run.status }];
    });
  }, [inGroup, snap?.activeRuns, snap?.members, snap?.run]);
  // A bot waiting on the user (an ask card, a computer takeover) can still be stopped, but its
  // card is the state: no typing dots under it.
  const workingGroupBots = activeGroupBots.filter((bot) => isRunWorking(bot.status));

  const scroll = useThreadListScroll({
    history,
    threadKey,
    botId,
    groupId,
    anchor: headerClearance.anchor,
    visibleBottomInset: bottomInset,
    latestRowKey: latestThreadRowKey(
      latestMessage?.id ?? null,
      feedback.unsentSends.map((attempt) => attempt.clientNonce),
      isOwnThreadMessage(latestMessage, userId),
    ),
  });

  useThreadFocus({
    botId,
    notificationThreadId,
    refreshMentionBots: refreshMentionRoster,
    markReadIfVisible,
  });

  const { isCurrentTarget, refresh, applyMessageJump, showLatest } = useThreadSync({
    history,
    scroll,
    botId,
    chatThreadId,
    groupId,
    messageId,
    readOnly,
    foreground,
    focused,
    sessionEpoch,
    userId,
    activeBotId,
    activeGroupId,
    readVisibleTarget,
    setExpandedPeerMarkers,
    setError,
    onRefreshed: feedback.refreshed,
    refreshMentionBots,
    markReadIfVisible,
  });

  const paging = useThreadPaging({
    history,
    scroll,
    botId,
    groupId,
    visibleMessages,
    anchor: headerClearance.anchor,
    setError,
    showLatest,
  });

  const composer = useThreadSend({
    botId,
    groupId,
    readOnly,
    threadKey,
    history,
    scroll,
    feedback,
    attachments,
    activeBotId,
    activeGroupId,
    isCurrentTarget,
    refresh,
    showLatest,
    markCaughtUp,
    shownThreadIdRef,
  });
  const { replyTarget, replyToMessage, replyQuotes, quoteTarget, setQuoteTarget } = composer;
  const openBot = useCallback(
    (id: string, botName: string) =>
      router.push({ pathname: "/thread", params: { botId: id, name: botName } }),
    [router],
  );

  const { runError, normalizedRunError, retry, detailsOpen, setDetailsOpen } = useThreadRunError(
    snap?.run,
    { botId, groupId, userId, isCurrentTarget },
  );

  // Event actions read the latest committed screen state without invalidating settled rows.
  const jump = useCallback(
    (id: string) => {
      void bestEffort(
        "jump to thread message",
        applyMessageJump({
          botId,
          groupId,
          messageId: reactionView.foldedInto.get(id) ?? id,
        }),
      );
    },
    [applyMessageJump, botId, groupId, reactionView.foldedInto],
  );
  const headerOptions = useThreadHeader({
    botId,
    displayName,
    titleBot,
    titleName,
    groupMembers,
    currentBotStatus,
    composingBots,
  });

  const skipImage = useSave<{ messageId: string; artifactId: string }>({
    save: (input, send) =>
      send("threads/skipImage", { ...(groupId ? { groupId } : { botId }), ...input }),
    onFailed: (error) => Alert.alert(imageSkipFailedLabel(), errorText(error, t`Try again.`)),
  });
  const rowActions = useLatestRowActions({
    skipImage: skipImage.run,
    helperToggle: scroll.helperToggle,
    reply: replyToMessage,
    quote: setQuoteTarget,
    select: setSelectableText,
    startSelection: selection.start,
    toggleSelection: selection.toggle,
    react: composer.react,
    markUnread: markUnreadFrom,
    answer: composer.answer,
    openBot,
    // A chat attachment opens the version it was sent with, not the newest.
    previewFile: (artifactId) =>
      router.push({ pathname: "/artifact", params: { artifactId, exact: "1" } }),
    previewImage: (target, gallery) =>
      router.push({
        pathname: "/image",
        params: {
          artifactId: target.artifactId,
          name: target.name,
          mimeType: target.mimeType,
          ...(groupId ? { groupId } : { botId }),
          ...(gallery
            ? {
                gallery: JSON.stringify(
                  gallery.map(({ artifactId: id, name, mimeType }) => ({ id, name, mimeType })),
                ),
              }
            : {}),
        },
      }),
    jump,
    dismissChoice: transcript.dismissChoice,
    layout: scroll.layoutJumpRow,
  });

  const { liveItems, renderMessageRow, renderItem } = useThreadRows({
    snap,
    userId,
    transcript,
    rowActions,
    botId,
    groupId,
    inGroup,
    readOnly,
    displayName,
    mentionBots,
    currentBot,
    currentBotStatus,
    userBubble,
    columnWidth,
    readSeq: readBoundary?.visit === readVisit.current.visit ? readBoundary.seq : null,
    markedUnreadMessageId,
    highlightedMessageId: scroll.highlightedMessageId,
    selectedIds: selection.ids,
  });

  const workingBots =
    !inGroup && titleBot && isRunWorking(currentBotStatus) && !hasLiveProgress
      ? [
          {
            id: titleBot.id,
            name: titleBot.name,
            color: titleBot.color,
            avatarSet: titleBot.avatarSet,
            status: currentBotStatus,
          },
        ]
      : inGroup
        ? workingGroupBots.map((bot) => ({
            id: bot.botId,
            name: bot.name,
            color: bot.color,
            avatarSet: bot.avatarSet,
            status: bot.status,
          }))
        : [];
  const workingStatus = activityStep
    ? activityStepLabel(activityStep)
    : (activityLine ??
      (workingRoutine
        ? t`Running ${ph({ name: workingRoutine })}…`
        : idleActivityLabel(workingBots.map((bot) => bot.status ?? ""))));
  const workingFooter = (
    <ThreadWorkingFooter
      bots={workingBots.map((bot) => ({
        ...bot,
        composing: composingBots.split(",").includes(bot.id),
      }))}
      atBottom={!scroll.state.detached}
      label={workingStatus}
      model={atWork ? modelName(atWork) : undefined}
    />
  );

  const loadEarlierControl =
    snap?.olderCursor != null ? (
      <LoadEarlierButton
        loading={paging.loadingOlder}
        onPress={() => void paging.loadOlderMessages()}
      />
    ) : null;

  const failedSendBubbles = feedback.unsentSends.map((attempt) => (
    <FailedSendBubble
      key={attempt.clientNonce}
      attempt={attempt}
      needsModel={needsModel}
      onRetry={() => composer.retry(attempt)}
      onDelete={() => feedback.discard(attempt)}
      userBubble={userBubble}
    />
  ));

  // Fetch failures stay visible at either paging edge; provider recovery belongs to the live end.
  const visibleRunError = liveEndRunError(normalizedRunError, scroll.pinnedNewerCursor);
  const visibleRetry = visibleRunError && !readOnly ? retry : null;
  const errorNotice = (
    <ThreadErrorNotice
      error={null}
      summary={visibleRunError?.summary ?? null}
      resetAt={visibleRunError?.resetAt}
      onDetails={() => setDetailsOpen(true)}
      action={null}
      retry={visibleRetry}
    />
  );

  return (
    <Animated.View style={[{ flex: 1, backgroundColor: tokens.background }, keyboardPadding]}>
      <Stack.Screen options={headerOptions} />
      {/* The keyboard's padding shrinks this, so the floating composer rides above it. */}
      <View style={{ flex: 1 }}>
        <NewestPageCards.Provider value={newestPages}>
          <ThreadMessageList
            scroll={scroll}
            pinnedListHandlers={paging.pinnedListHandlers}
            threadKey={threadKey}
            headerClearance={headerClearance}
            bottomInset={bottomInset}
            columnPadding={columnPadding}
            visibleMessages={visibleMessages}
            liveItems={liveItems}
            renderItem={renderItem}
            renderMessageRow={renderMessageRow}
            loadEarlierControl={loadEarlierControl}
            failedSendBubbles={failedSendBubbles}
            errorNotice={errorNotice}
            workingFooter={workingFooter}
            loadingNewer={paging.loadingNewer}
            showLatest={showLatest}
          />
        </NewestPageCards.Provider>
        {headerHeight > 0 ? (
          // Ends halfway down the floating header's 44pt pills.
          <ThreadEdgeFade
            edge="top"
            style={{ height: headerHeight - THREAD_HEADER_PILL_BOTTOM_INSET - 22 }}
          />
        ) : null}
        {/* Shrinks (the suggestion lists scroll) so the input and Send stay above the keyboard. */}
        <ThreadComposerDock
          hidden={readOnly}
          keyboardProgress={keyboard.progress}
          columnPadding={columnPadding}
          notice={<ThreadFetchErrorNotice error={error} showingSaved={showingSaved} />}
          onHeight={setDockHeight}
          replyTarget={replyTarget}
          authorOf={(message) =>
            messageAuthorName(
              message ?? {},
              userId,
              (replyBotId) => botDisplayName(snap?.members, mentionBots, replyBotId) ?? displayName,
              { you: t`You`, bot: t`Bot` },
            )
          }
          replyQuotes={replyQuotes}
          onRemoveQuote={composer.removeQuote}
          onCommentQuote={composer.setQuoteComment}
          threadTarget={artifactTarget}
          onDismissReply={() => replyToMessage(null)}
          attachmentNotice={attachments.attachmentNotice}
          attachments={attachments.activePendingAttachments}
          selectionBar={
            selection.ids ? (
              <SelectionBar
                count={selection.count}
                onCancel={selection.cancel}
                onCopy={() => void selection.copy()}
              />
            ) : undefined
          }
          onRemoveAttachment={(id) =>
            attachments.setPendingAttachments((current) => current.filter((item) => item.id !== id))
          }
        >
          <ThreadComposer
            key={shownThreadId ? `${threadKey}:${shownThreadId}` : threadKey}
            ref={composer.composerRef}
            draftScope={draftScope}
            composerMentionTargets={composerMentionTargets}
            composerPrompt={composerPrompt}
            replyTargetId={replyTarget?.id}
            replyQuotes={replyQuotes.map(({ message, text, comment }) => ({
              messageId: message.id,
              text,
              ...(comment ? { comment } : {}),
            }))}
            attachmentIds={attachments.activePendingAttachments.map((attachment) => attachment.id)}
            // Until the bot's chat is known, a send could land in a chat a mode switch replaced.
            sending={Boolean(botId && !shownThreadId)}
            styles={styles}
            attachActions={attachments.attachActions}
            attachFrom={attachments.attachFrom}
            send={composer.send}
          />
        </ThreadComposerDock>
      </View>
      {selectableText !== null ? (
        <SelectTextSheet text={selectableText} onClose={() => setSelectableText(null)} />
      ) : null}
      <RunErrorSheet
        details={detailsOpen ? runError : null}
        summary={normalizedRunError?.summary}
        onClose={() => setDetailsOpen(false)}
        action={null}
        retry={visibleRetry}
      />
      {quoteTarget ? (
        <QuoteSheet
          message={quoteTarget}
          onCancel={() => setQuoteTarget(null)}
          onQuote={(excerpt) => {
            composer.addQuote(quoteTarget, excerpt);
            setQuoteTarget(null);
          }}
        />
      ) : null}
    </Animated.View>
  );
}
