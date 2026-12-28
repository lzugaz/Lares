import type { MessageReaction, ThreadMessage } from "@lares/contracts";
import { canReactToThreadMessage, MESSAGE_REACTIONS } from "@lares/contracts";
import {
  canMarkMessageUnread,
  canPinMessage,
  copyableMessageText,
  formatTimeSeparator,
  reportReplyUrl,
  skippableMessageImages,
} from "@lares/core";
import { imageSkipActionLabel, imageSkipFailedLabel } from "@lares/i18n/image-skip";
import {
  CopyTextFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  useCopyText,
} from "@lares/ui-web";
import { i18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  Check,
  Copy,
  Flag,
  Hash,
  ImageOff,
  MessageSquareDot,
  MoreHorizontal,
  Pin,
  PinOff,
  Reply,
  Smile,
  Square,
  Volume2,
} from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { MessageHoverMetadata } from "../../../components/messages/MessageHoverMetadata";
import { isPendingSendMessage } from "../../../lib/composer/pending-send";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { useSave } from "../../../lib/query/query";

import { useMessagePins } from "./message-pins";

type MessageHoverActionsProps = {
  message: ThreadMessage;
  /** Shown beside the actions, also while a reply streams. */
  modelLabel?: ReactNode;
  /** Which edge the message hugs: a bot's reply starts, your bubble ends. */
  align: "start" | "end";
  /** Names whose message this is, when the chat names speakers. */
  speakerName?: string;
  onReply: (message: ThreadMessage) => void;
  onMarkUnread: (message: ThreadMessage) => void;
  markedUnread?: boolean;
  skipImageTarget?: ArtifactTarget;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
  speech?: { speaking: boolean; disabled: boolean; onSpeak: () => void };
};

export function MessageHoverActions(props: MessageHoverActionsProps) {
  const { message, skipImageTarget } = props;
  const images = skippableMessageImages(message, Boolean(skipImageTarget));
  return skipImageTarget && images.length ? (
    <MessageHoverActionsWithSkip {...props} target={skipImageTarget} images={images} />
  ) : (
    <MessageActions {...props} />
  );
}

function MessageHoverActionsWithSkip({
  target,
  images,
  ...props
}: MessageHoverActionsProps & {
  target: ArtifactTarget;
  images: ReturnType<typeof skippableMessageImages>;
}) {
  const save = useSave({
    save: (artifactId: string, rpc) =>
      rpc.threads.skipImage({ ...target, messageId: props.message.id, artifactId }),
    failed: imageSkipFailedLabel(),
  });
  return <MessageActions {...props} skipImage={{ ...save, images }} />;
}

function MessageActions({
  message,
  align,
  speakerName,
  onReply,
  onMarkUnread,
  markedUnread = false,
  skipImage,
  onReact,
  speech,
  modelLabel,
}: MessageHoverActionsProps & {
  skipImage?: {
    run: (artifactId: string) => void;
    pending: boolean;
    images: ReturnType<typeof skippableMessageImages>;
  };
}) {
  const { t } = useLingui();
  const messagePins = useMessagePins();
  const pinned = messagePins?.ids.has(message.id) ?? false;
  const [copiedNow, copy, copyFailed, resetCopy, copyFailedText] = useCopyText();
  // The text the last successful copy put on the clipboard: a message that changes during the
  // confirmation no longer shows as copied.
  const [copiedText, setCopiedText] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [reactionsOpen, setReactionsOpen] = useState(false);

  // A streaming reply and an unconfirmed send have nothing to act on yet; holding the row's
  // height keeps the transcript still when they do.
  if (message.id.startsWith("progress:") || isPendingSendMessage(message)) {
    return (
      <div className="mt-0.5 flex h-7 items-center [@media(hover:none)]:h-11">
        {modelLabel ? (
          <span
            data-testid="message-model"
            className="ms-1 truncate text-caption text-muted-foreground"
          >
            {modelLabel}
          </span>
        ) : null}
      </div>
    );
  }

  const when = formatTimeSeparator(message.createdAt, i18n.locale || "en", {
    today: t`Today`,
    yesterday: t`Yesterday`,
  });
  let groupLabel = t`Message actions`;
  if (speakerName && when) groupLabel = t`Message actions, ${speakerName}, ${when}`;
  else if (speakerName) groupLabel = t`Message actions, ${speakerName}`;
  else if (when) groupLabel = t`Message actions, ${when}`;
  const text = copyableMessageText(message);
  const copiedMessage = copiedNow && copiedText === text;
  const copiedId = copiedNow && copiedText === message.id;
  const copied = copiedMessage || copiedId;

  function copyMessage() {
    if (!text) return;
    void copy(text).then((ok) => {
      if (ok) setCopiedText(text);
    });
  }

  function reportReply() {
    const hint = t`GitHub issues are public. Paste only what you want to share, and say what was wrong with the reply.`;
    window.open(reportReplyUrl(hint), "_blank", "noopener,noreferrer");
  }

  function copyMessageId() {
    void copy(message.id).then((ok) => {
      if (ok) setCopiedText(message.id);
    });
  }

  const iconButtonClass =
    "grid h-11 w-11 place-items-center text-muted-foreground transition-colors rounded-md hover:bg-accent hover:text-foreground disabled:opacity-50 [@media(hover:hover)_and_(pointer:fine)]:h-7 [@media(hover:hover)_and_(pointer:fine)]:w-7";

  return (
    <MessageHoverMetadata
      pinned={moreOpen || reactionsOpen || copied || Boolean(speech?.speaking)}
      align={align}
      label={modelLabel}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset brings form styling the rail does not want */}
      <div
        data-testid="message-hover-actions"
        role="group"
        aria-label={groupLabel}
        className="flex items-center gap-0.5"
      >
        {text ? (
          <button
            type="button"
            aria-label={t`Copy`}
            onClick={copyMessage}
            className={iconButtonClass}
          >
            {copiedMessage ? (
              <Check size={15} strokeWidth={1.7} />
            ) : (
              <Copy size={15} strokeWidth={1.7} />
            )}
          </button>
        ) : null}
        {speech ? (
          <button
            type="button"
            aria-label={speech.speaking ? t`Stop reading aloud` : t`Read aloud`}
            disabled={!speech.speaking && speech.disabled}
            onClick={speech.onSpeak}
            className={iconButtonClass}
          >
            {speech.speaking ? (
              <Square size={13} strokeWidth={1.7} />
            ) : (
              <Volume2 size={15} strokeWidth={1.7} />
            )}
          </button>
        ) : null}
        {canReactToThreadMessage(message) ? (
          <Popover open={reactionsOpen} onOpenChange={setReactionsOpen}>
            <PopoverTrigger aria-label={t`React`} className={iconButtonClass}>
              <Smile size={15} strokeWidth={1.7} />
            </PopoverTrigger>
            <PopoverContent
              align={align}
              className="w-auto flex-row gap-0 rounded-2xl p-1.5"
              aria-label={t`Reactions`}
            >
              {MESSAGE_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={emoji}
                  className="grid h-11 w-11 place-items-center rounded-xl text-heading1 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => {
                    setReactionsOpen(false);
                    void onReact(message, emoji);
                  }}
                >
                  {emoji}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : null}
        <button
          type="button"
          aria-label={t`Reply`}
          onClick={() => onReply(message)}
          className={iconButtonClass}
        >
          <Reply size={15} strokeWidth={1.7} />
        </button>
        <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
          <DropdownMenuTrigger aria-label={t`More`} className={iconButtonClass}>
            {copiedId ? (
              <Check size={15} strokeWidth={1.7} />
            ) : (
              <MoreHorizontal size={15} strokeWidth={1.7} />
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align={align} className="w-auto">
            {canMarkMessageUnread(message) && !markedUnread ? (
              <DropdownMenuItem
                onClick={() => {
                  setMoreOpen(false);
                  onMarkUnread(message);
                }}
              >
                <MessageSquareDot size={14} strokeWidth={1.7} />
                <Trans>Mark as unread</Trans>
              </DropdownMenuItem>
            ) : null}
            {messagePins?.setPin && (pinned || canPinMessage(message)) ? (
              <DropdownMenuItem
                onClick={() => messagePins.setPin?.({ messageId: message.id, pinned: !pinned })}
              >
                {pinned ? <PinOff size={14} /> : <Pin size={14} />}
                {pinned ? <Trans>Unpin message</Trans> : <Trans>Pin message</Trans>}
              </DropdownMenuItem>
            ) : null}
            {skipImage
              ? skipImage.images.map((image) => (
                  <DropdownMenuItem
                    key={image.artifactId}
                    disabled={skipImage.pending}
                    onClick={() => skipImage.run(image.artifactId)}
                  >
                    <ImageOff size={14} />
                    {imageSkipActionLabel(image.name)}
                  </DropdownMenuItem>
                ))
              : null}
            {canMarkMessageUnread(message) ? (
              <DropdownMenuItem onClick={copyMessageId}>
                <Hash size={14} strokeWidth={1.7} />
                <Trans>Copy id</Trans>
              </DropdownMenuItem>
            ) : null}
            {message.role === "bot" ? (
              <DropdownMenuItem onClick={reportReply}>
                <Flag size={14} strokeWidth={1.7} />
                <Trans>Report this reply</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <span role="status" className="sr-only">
          {copied ? t`Copied` : null}
        </span>
      </div>
      <CopyTextFallback
        open={copyFailed}
        onOpenChange={resetCopy}
        text={copyFailedText}
        label={t`Copy`}
      />
    </MessageHoverMetadata>
  );
}
