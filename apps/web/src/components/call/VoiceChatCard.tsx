import { useNow, useTimeout } from "@lares/chat-ui/hooks";
import type { VoiceChatGroup } from "@lares/core";
import { callRequestBlock, callTranscript, voiceChatDuration, voiceChatSummary } from "@lares/core";
import { Button, buttonVariants, Collapsible, CollapsibleContent, cn } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown, Phone, PhoneIncoming, PhoneMissed } from "lucide-react";
import { useMemo, useState } from "react";
import { useCallConnectedAt } from "../../lib/calls/call-session";
import { BuiCard } from "../ai/primitives";

export function VoiceChatCard({
  group,
  revealMessageId,
  onCallBack,
  memberName,
}: {
  group: VoiceChatGroup;
  revealMessageId?: string;
  onCallBack?: () => void;
  /** In a group chat: which bot said a line. */
  memberName?: (botId: string | undefined) => string | undefined;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const revealed =
    revealMessageId != null && group.messages.some((message) => message.id === revealMessageId);
  // A jump looks the row up in the same commit. Expand during render so the row exists,
  // and leave the card open after the request clears.
  if (revealed && !open) setOpen(true);
  /** Present when the bot placed this call; the card then follows the call's outcome. */
  const request = callRequestBlock(group.messages[0]?.blocks);
  // While this is the call in progress, the card counts it from when it connected.
  const connectedAt = useCallConnectedAt(group.callId);
  const live = connectedAt !== null && !group.marker;
  const clock = useNow(live ? 1000 : null);
  const seconds = live
    ? Math.max(0, Math.floor((clock - connectedAt) / 1000))
    : voiceChatDuration(group);
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  // Re-render at the ring's end so the card turns missed without waiting for the server.
  const [now, setNow] = useState(() => Date.now());
  const ringEnd = request?.status === "ringing" ? request.expiresAt : undefined;
  const untilRingEnd = useMemo(
    () => (ringEnd ? Math.max(0, Date.parse(ringEnd) - Date.now()) : null),
    [ringEnd],
  );
  useTimeout(() => setNow(Date.now()), untilRingEnd, ringEnd);
  const ringing =
    request?.status === "ringing" && Date.parse(request.expiresAt) > Math.max(now, Date.now());
  // A call that rang out reads as missed even before the server's ring-out lands.
  const missed =
    request?.status === "declined" ||
    request?.status === "missed" ||
    (request?.status === "ringing" && !ringing);
  const title = live
    ? t`On a call`
    : !request
      ? t`Phone call`
      : ringing
        ? t`Calling you…`
        : missed
          ? t`Missed call`
          : t`Incoming call`;
  const detail =
    live || !request
      ? duration
      : ringing
        ? ""
        : request.status === "declined"
          ? t`You declined`
          : missed
            ? ""
            : duration;
  const summary = missed || ringing ? (request?.reason ?? "") : voiceChatSummary(group);
  // The opening was spoken, not posted: show it as the call's first bot turn.
  const transcript = [
    ...(request && !missed && !ringing && request.opening
      ? [{ id: `${group.key}:opening`, messageIds: [], role: "bot", text: request.opening }]
      : []),
    ...callTranscript(group).map((line) => ({
      ...line,
      name: line.role === "bot" ? memberName?.(line.botId) : undefined,
    })),
  ];
  const expandable = transcript.some((line) => line.text);
  const Icon = !request ? Phone : missed ? PhoneMissed : PhoneIncoming;
  return (
    <BuiCard
      data-testid="voice-chat-card"
      data-call-status={request?.status}
      className={cn(
        "w-full max-w-[min(74%,calc(100%_-_6rem))]",
        // The user's own call sits on their side; the bot's call on the bot's.
        request ? "me-auto" : "ms-auto",
      )}
    >
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={expandable ? open : undefined}
          disabled={!expandable}
          onClick={() => setOpen((wasOpen) => !wasOpen)}
          className="flex min-w-0 flex-1 items-center gap-2 text-start disabled:cursor-default"
        >
          <Icon
            className={cn(
              "size-4 shrink-0",
              missed
                ? "text-destructive"
                : ringing || live
                  ? "text-success"
                  : "text-muted-foreground",
            )}
            aria-hidden="true"
          />
          <span className="text-body font-medium text-foreground">{title}</span>
          {detail ? (
            <span className="truncate text-label tabular-nums text-muted-foreground">{detail}</span>
          ) : null}
          {expandable ? (
            <span
              className={cn(
                buttonVariants({ variant: "ghost", size: "icon-sm" }),
                "ms-auto pointer-events-none text-muted-foreground",
              )}
            >
              <span className="sr-only">{open ? t`Hide transcript` : t`Show transcript`}</span>
              <ChevronDown
                className={cn(
                  "size-4 transition-transform duration-150 ease-out motion-reduce:transition-none",
                  open && "rotate-180",
                )}
              />
            </span>
          ) : null}
        </button>
        {missed && onCallBack ? (
          <Button size="sm" className="shrink-0" onClick={onCallBack}>
            {t`Call back`}
          </Button>
        ) : null}
      </div>
      {!open && summary ? (
        <p className="truncate px-3 pb-2 text-body text-muted-foreground" dir="auto">
          {summary}
        </p>
      ) : null}
      <Collapsible open={open} className="contents">
        <CollapsibleContent className="flex flex-col">
          <div className="space-y-1.5 px-3 pb-3 text-body">
            {transcript.map((line) => {
              // A jump to any message folded into this line has to find a row.
              const folded = line.messageIds
                .filter((id) => id !== line.id)
                .map((id) => <span key={id} data-message-id={id} className="sr-only" />);
              if (!line.text) {
                return (
                  <span key={line.id} data-message-id={line.id} className="sr-only">
                    {folded}
                  </span>
                );
              }
              return (
                <p
                  key={line.id}
                  data-message-id={line.id}
                  dir="auto"
                  className={cn(
                    line.role === "user"
                      ? "text-end text-muted-foreground"
                      : "rounded-md bg-muted/60 px-3 py-2 text-foreground",
                  )}
                >
                  {"name" in line && line.name ? (
                    <span className="font-medium">{line.name} </span>
                  ) : null}
                  {line.text}
                  {folded}
                </p>
              );
            })}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </BuiCard>
  );
}
