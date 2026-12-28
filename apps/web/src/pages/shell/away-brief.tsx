import type { AwayBrief as Brief } from "@lares/contracts";
import { bestEffort } from "@lares/logging/best-effort";
import { BotAvatar, Button, SectionHeading } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { rpc } from "../../lib/query/rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { useWaitingNeedLabel } from "./sidebar/waiting-list";

/** The server hears that the person is here at most this often. */
const TOUCH_EVERY_MS = 5 * 60_000;
/** Things only a person does; an open window left alone sends none of them. */
const INPUTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/**
 * "While you were away": read when the app opens and again when the person returns to a window
 * left open. Input drives it, so nothing is polled and an unattended window never counts.
 */
export function AwayBrief({
  openSpaceChat,
}: {
  openSpaceChat: (spaceId: string, path: string) => void;
}) {
  const [brief, setBrief] = useState<Brief | null>(null);
  const touchedAt = useRef(0);
  const seen = useRef<string | null>(null);
  const dismissed = useRef<string | null>(null);
  const show = (next: Brief | null) => {
    if (next && next.since !== dismissed.current) setBrief(next);
  };

  useEffect(() => {
    void bestEffort(
      "read what happened while away",
      rpc.away.get().then((result) => show(result.brief)),
    );
  }, []);

  const onInput = () => {
    // Someone doing something while the card is up has seen it, so no other device repeats it.
    if (brief && seen.current !== brief.since) {
      seen.current = brief.since;
      void bestEffort("mark the away brief seen", rpc.away.seen({ since: brief.since }));
    }
    if (Date.now() - touchedAt.current < TOUCH_EVERY_MS) return;
    touchedAt.current = Date.now();
    void bestEffort(
      "record that the person is here",
      rpc.away.touch().then((result) => show(result.brief)),
    );
  };

  const close = () => {
    dismissed.current = brief?.since ?? null;
    setBrief(null);
  };
  return (
    <>
      {INPUTS.map((type) => (
        <Input key={type} type={type} onInput={onInput} />
      ))}
      {brief ? (
        <AwayBriefCard
          brief={brief}
          onClose={close}
          onOpen={(spaceId, path) => {
            close();
            openSpaceChat(spaceId, path);
          }}
        />
      ) : null}
    </>
  );
}

function Input({ type, onInput }: { type: (typeof INPUTS)[number]; onInput: () => void }) {
  useEventListener(window, type, onInput, { capture: true, passive: true });
  return null;
}

function AwayBriefCard({
  brief,
  onOpen,
  onClose,
}: {
  brief: Brief;
  onOpen: (spaceId: string, path: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const need = useWaitingNeedLabel();
  const { assistant, needs, failed, done, more } = brief;
  const parts = [
    { key: "needs", title: t`Needs your OK`, more: more.needs, lines: needs.map(line(need)) },
    // The section already says they failed, so a line says why.
    {
      key: "failed",
      title: t`Failed`,
      more: more.failed,
      lines: failed.map(line((entry) => entry.detail)),
    },
    { key: "done", title: t`Done`, more: more.done, lines: done.map(line((e) => e.detail)) },
  ];
  return (
    <section
      aria-label={t`While you were away`}
      data-testid="away-brief"
      className="absolute end-3 top-14 z-30 flex max-h-[calc(100%-8rem)] w-[22rem] max-w-[calc(100%-1.5rem)] flex-col rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
    >
      <header className="flex items-center gap-2 py-2 ps-3.5 pe-2">
        {assistant ? (
          <BotAvatar
            identity={assistant.botId}
            color={assistant.color}
            avatarSet={assistant.avatarSet}
            size={24}
          />
        ) : null}
        <SectionHeading as="h2" className="min-w-0 flex-1 text-body">
          <Trans>While you were away</Trans>
        </SectionHeading>
        <Button type="button" variant="ghost" size="icon" aria-label={t`Dismiss`} onClick={onClose}>
          <X size={16} strokeWidth={1.8} aria-hidden="true" />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto px-1.5 pb-2">
        {parts.map((part) =>
          part.lines.length ? (
            <section key={part.key} aria-label={part.title}>
              <SectionHeading variant="label" className="px-2 pt-1.5 pb-0.5">
                {part.title}
              </SectionHeading>
              {part.lines.map(({ entry, text }) => (
                <Line
                  key={entry.id}
                  name={entry.botName}
                  onOpen={() => onOpen(entry.spaceId, entry.path)}
                >
                  {text}
                </Line>
              ))}
              {part.more ? (
                <p className="px-2 py-0.5 text-label text-muted-foreground/80">
                  <Trans>and {part.more} more</Trans>
                </p>
              ) : null}
            </section>
          ) : null,
        )}
      </div>
    </section>
  );
}

function line<Entry>(text: (entry: Entry) => string) {
  return (entry: Entry) => ({ entry, text: text(entry) });
}

function Line({
  name,
  children,
  onOpen,
}: {
  name: string;
  children: ReactNode;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-baseline gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
    >
      <span className="max-w-[40%] shrink-0 truncate text-body-sm font-medium text-foreground">
        {name}
      </span>
      <span className="min-w-0 flex-1 truncate text-body-sm text-muted-foreground">{children}</span>
    </button>
  );
}
