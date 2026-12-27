import type { LoginFieldInput, MessageReaction } from "@lares/contracts";
import {
  MAX_REPLY_QUOTES,
  messageTextFits,
  THREAD_MESSAGE_TEXT_MAX_LENGTH,
} from "@lares/contracts";
import {
  applyThreadSendReceipt,
  attachmentsForThread,
  newClientId,
  replyTextWithComments,
  resolveComposerSendPlan,
} from "@lares/core";
import { useLingui } from "@lingui/react/macro";
import { useNavigation, useRouter } from "expo-router";
import type { RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import type { ThreadComposerHandle } from "../../../components/composer/thread-composer";
import { currentApiBase, rpc, selectedSpaceId } from "../../api/api";
import type { MobileBot, MobileMessage, MobileSnapshot } from "../../api/mobile-types";
import { currentSessionGeneration, loadSessionToken } from "../../api/session";
import { errorText } from "../../api/user-error";
import { subscribeComposerOffer } from "../../composer/composer-offer";
import { dateLocaleForUi } from "../../i18n/i18n";
import { hapticImpact, hapticSuccess } from "../../native/haptics";
import { resumeLiveNotifications } from "../../notifications/live-notifications";
import type { ThreadListScroll } from "../scroll/thread-list-scroll";
import { answerThreadMessage } from "../thread-answer";
import type { ThreadHistory } from "../thread-history";
import { previewMessageText } from "../thread-message-text";
import type { useThreadAttachments } from "./thread-attachments";
import type { SendAttempt, useThreadFeedback } from "./thread-feedback";
import { subscribeDelivered } from "./thread-feedback";
import { prepareUnsentSends } from "./unsent-sends";

/** A passage picked to quote in the next reply, with the comment written on it. */
export type ArmedQuote = { message: MobileMessage; text: string; comment?: string };
const NO_QUOTES: readonly ArmedQuote[] = [];

/**
 * What the chat sends: composer messages with their reply and attachments, retries, ask
 * answers and reactions.
 */
export function useThreadSend({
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
}: {
  botId?: string;
  groupId?: string;
  readOnly: boolean;
  threadKey: string | undefined;
  history: ThreadHistory;
  scroll: ThreadListScroll;
  feedback: ReturnType<typeof useThreadFeedback>;
  attachments: ReturnType<typeof useThreadAttachments>;
  activeBotId: RefObject<string | undefined>;
  activeGroupId: RefObject<string | undefined>;
  isCurrentTarget: (botId: string | undefined, groupId: string | undefined) => boolean;
  refresh: () => Promise<MobileSnapshot | undefined>;
  showLatest: () => void;
  /** Clears the "New" divider: the user has caught up. */
  markCaughtUp: () => void;
  /** The bot's chat on screen before its snapshot loads. */
  shownThreadIdRef: RefObject<string | undefined>;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const navigation = useNavigation();
  const {
    attachmentKey,
    pendingAttachments,
    setPendingAttachments,
    setAttachmentNotice,
  } = attachments;
  const { setError } = feedback;
  const composerRef = useRef<ThreadComposerHandle>(null);
  const [replyTarget, setReplyTarget] = useState<MobileMessage | null>(null);
  const [replyQuotes, setReplyQuotes] = useState<readonly ArmedQuote[]>(NO_QUOTES);
  const [quoteTarget, setQuoteTarget] = useState<MobileMessage | null>(null);
  const preparingSend = useRef(false);

  // attachmentKey tells a bot's shared and private chats apart, so a quote never crosses them.
  useEffect(() => {
    setPendingAttachments((current) => attachmentsForThread(current, attachmentKey));
    setReplyTarget(null);
    setReplyQuotes(NO_QUOTES);
    setQuoteTarget(null);
    setAttachmentNotice(null);
    setError(null);
  }, [threadKey, attachmentKey]);

  /** Arms these quotes; the first one's message is the reply target. */
  function armQuotes(quotes: readonly ArmedQuote[]) {
    setReplyTarget(quotes[0]?.message ?? null);
    setReplyQuotes(quotes.length ? quotes : NO_QUOTES);
  }
  /** A reply to a whole message quotes nothing, so it takes the place of any quotes. */
  function replyToMessage(message: MobileMessage | null) {
    setReplyTarget(message);
    setReplyQuotes(NO_QUOTES);
  }
  function addQuote(message: MobileMessage, text: string) {
    const quotes = replyTarget ? replyQuotes : NO_QUOTES;
    if (quotes.some((quote) => quote.message.id === message.id && quote.text === text)) return;
    if (quotes.length >= MAX_REPLY_QUOTES) {
      setError(t`A reply can quote up to ${MAX_REPLY_QUOTES} passages.`);
      return;
    }
    armQuotes([...quotes, { message, text }]);
  }
  function removeQuote(index: number) {
    armQuotes(replyQuotes.filter((_, place) => place !== index));
  }
  function setQuoteComment(index: number, comment: string) {
    armQuotes(
      replyQuotes.map((quote, place) =>
        place === index
          ? { message: quote.message, text: quote.text, comment: comment || undefined }
          : quote,
      ),
    );
  }
  // An app card in this chat offers its text straight into the open composer.
  useEffect(
    () =>
      threadKey
        ? subscribeComposerOffer(threadKey, (text) => composerRef.current?.addReply(text))
        : undefined,
    [threadKey],
  );
  function followOwnSend() {
    // Writing in the chat means the user has caught up, so the "New" divider goes.
    markCaughtUp();
    if (history.pinnedAroundRef.current || history.jumpScrollTarget.current) showLatest();
    scroll.follow(scroll.behavior.current.onOwnSend());
  }

  async function send() {
    if (readOnly) return;
    const initialBotTarget = botId;
    const initialGroupTarget = groupId;
    if ((!initialBotTarget && !initialGroupTarget) || preparingSend.current) return;
    const originThreadKey = initialGroupTarget ?? initialBotTarget;
    const submitted = composerRef.current?.snapshot();
    if (!submitted) return;
    // The chat on screen when the person pressed send; a switch between shared and private
    // chats while the send is prepared stops it rather than sending into the other chat.
    const shownThreadId = () =>
      initialBotTarget && history.snapRef.current?.botId === initialBotTarget
        ? history.snapRef.current.threadId
        : initialBotTarget
          ? shownThreadIdRef.current
          : undefined;
    const initialThreadId = shownThreadId();
    // The chat the attachments were picked for, never another chat of the same bot.
    const attachments = attachmentsForThread(pendingAttachments, attachmentKey);
    const plan = resolveComposerSendPlan({
      text: submitted.promptText,
      mentions: submitted.mentions,
      // Quotes are a message of their own.
      hasAttachments: attachments.length > 0 || replyQuotes.length > 0,
    });
    if (plan.isNoOp) return;
    preparingSend.current = true;
    hapticImpact();
    try {
      await prepareUnsentSends();
    } catch (error) {
      Alert.alert(t`Failed to send message`, errorText(error));
      return;
    } finally {
      preparingSend.current = false;
    }
    if (
      !isCurrentTarget(initialBotTarget, initialGroupTarget) ||
      shownThreadId() !== initialThreadId ||
      JSON.stringify(submitted) !== JSON.stringify(composerRef.current?.snapshot())
    )
      return;
    const reroutedToGroup = Boolean(
      plan.rerouteGroupId && plan.rerouteGroupId !== initialGroupTarget,
    );
    const groupTarget = plan.rerouteGroupId ?? initialGroupTarget;
    const botTarget = reroutedToGroup ? undefined : initialBotTarget;
    const sentQuotes = (reroutedToGroup ? NO_QUOTES : replyQuotes).map(
      ({ message, text, comment }) => ({
        messageId: message.id,
        text,
        ...(comment?.trim() ? { comment: comment.trim() } : {}),
      }),
    );
    if (
      plan.shouldSend &&
      !messageTextFits(
        replyTextWithComments(
          sentQuotes.map((quote) => quote.comment),
          plan.trimmed,
        ),
      )
    ) {
      const limit = new Intl.NumberFormat(dateLocaleForUi()).format(THREAD_MESSAGE_TEXT_MAX_LENGTH);
      Alert.alert(t`Failed to send message`, t`Messages can be up to ${limit} characters.`);
      return;
    }
    const typedText = submitted.promptText;
    let attempt: SendAttempt;
    try {
      attempt = feedback.sendAttempt({
        originThreadKey: originThreadKey!,
        displayText: sentQuotes.length
          ? replyTextWithComments(
              sentQuotes.map((quote) => quote.comment),
              typedText,
            )
          : typedText,
        replyPreview:
          sentQuotes[0]?.text ?? (replyTarget ? previewMessageText(replyTarget) : null),
        initialBotTarget,
        botTarget,
        groupTarget,
        reroutedToGroup,
        plan,
        attachments,
        replyTargetId: sentQuotes.length ? undefined : replyTarget?.id,
        ...(sentQuotes.length ? { replyQuotes: sentQuotes } : {}),
        expectedThreadId: botTarget ? initialThreadId : undefined,
      });
    } catch (error) {
      Alert.alert(t`Failed to send message`, errorText(error));
      return;
    }
    composerRef.current?.reset();
    setPendingAttachments((current) =>
      current.filter((attachment) => !submitted.attachmentIds.includes(attachment.id)),
    );
    setReplyTarget(null);
    setReplyQuotes(NO_QUOTES);
    setAttachmentNotice(null);
    followOwnSend();
    await deliver(attempt);
  }

  async function deliver(attempt: SendAttempt, force = false) {
    if (!readOnly) await feedback.send(attempt, force);
  }

  function retry(attempt: SendAttempt) {
    followOwnSend();
    void deliver(attempt, true);
  }

  function afterDelivered(attempt: SendAttempt) {
    const { initialBotTarget, botTarget, groupTarget, reroutedToGroup, plan } = attempt.payload;
    const generation = currentSessionGeneration();
    const apiBase = currentApiBase();
    const spaceId = selectedSpaceId();
    void loadSessionToken()
      .then((token) => {
        if (
          generation === currentSessionGeneration() &&
          apiBase === currentApiBase() &&
          spaceId === selectedSpaceId()
        )
          return resumeLiveNotifications(apiBase, token, spaceId ?? "");
      })
      .catch(() => undefined);
    if (
      attempt.payload.originThreadKey !== (activeGroupId.current ?? activeBotId.current) ||
      !navigation.isFocused()
    )
      return;
    hapticSuccess();
    if (reroutedToGroup && groupTarget) {
      router.push({
        pathname: "/group-thread",
        params: { groupId: groupTarget, name: plan.rerouteGroupName ?? t`Group` },
      });
      return;
    }
    if (isCurrentTarget(botTarget, groupTarget)) {
      // Show the accepted run right away, but only where a refresh follows: if the run already
      // finished and its terminal event was missed, that refresh drops the queued run shown here.
      if (botTarget && attempt.acceptedRun) {
        const shown = history.snapRef.current;
        const receipt = { botId: botTarget, ...attempt.acceptedRun };
        const next = applyThreadSendReceipt(shown, receipt, history.terminalRunIds.current);
        if (next !== shown) history.commitSnap(next);
      }
      if (history.pinnedAroundRef.current) showLatest();
      void refresh().catch(() => undefined);
    }
  }

  const afterDeliveredRef = useRef(afterDelivered);
  afterDeliveredRef.current = afterDelivered;
  useEffect(() => subscribeDelivered((attempt) => afterDeliveredRef.current(attempt)), []);

  const answer = useCallback(
    (
      message: MobileMessage,
      answer: string,
      fields?: readonly LoginFieldInput[],
      dismiss?: boolean,
      remember?: false,
    ) =>
      answerThreadMessage(
        {
          botId,
          groupId,
          readOnly,
          rpc,
          isCurrentTarget,
          isFocused: () => navigation.isFocused(),
          refresh,
          markRead: markCaughtUp,
        },
        message,
        answer,
        fields,
        dismiss,
        remember,
      ),
    [botId, groupId, readOnly, navigation],
  );

  async function react(message: MobileMessage, reaction: MessageReaction) {
    if (readOnly) return false;
    const targetBotId = botId;
    const targetGroupId = groupId;
    if (!targetBotId && !targetGroupId) return false;
    try {
      const result = await rpc("threads/react", {
        ...(targetGroupId ? { groupId: targetGroupId } : { botId: targetBotId! }),
        messageId: message.id,
        reaction,
        clientNonce: newClientId(),
      });
      if (result.runIds?.length && isCurrentTarget(targetBotId, targetGroupId)) {
        // The reaction is saved; a failed refresh is caught up by live events.
        await refresh().catch(() => {});
      }
      return true;
    } catch (err) {
      if (!isCurrentTarget(targetBotId, targetGroupId)) return false;
      Alert.alert(t`Could not update reaction`, errorText(err, t`Try again.`));
      return false;
    }
  }

  return {
    composerRef,
    replyTarget,
    replyToMessage,
    replyQuotes: replyTarget ? replyQuotes : NO_QUOTES,
    addQuote,
    removeQuote,
    setQuoteComment,
    quoteTarget,
    setQuoteTarget,
    send,
    retry,
    answer,
    react,
  };
}
