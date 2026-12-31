import { askDetailParts, isLongAskDetail } from "@lares/core";
import { Button, cn } from "@lares/ui-web";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";

/**
 * What a card is about: a note as written, or an approval's everyday reason with the command or
 * tool input one tap away.
 */
export function AskDetail({
  detail,
  reason,
  prose,
}: {
  detail: string;
  reason?: string;
  prose: boolean;
}) {
  const [open, setOpen] = useState(false);
  const parts = askDetailParts({ detail, reason });
  if (!parts.reason) return <DetailText detail={detail} prose={prose} />;
  return (
    <>
      <DetailText detail={parts.reason} prose />
      {parts.technical ? (
        <Button
          variant="link"
          size="sm"
          className="px-0"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <Trans>Hide details</Trans> : <Trans>Show details</Trans>}
        </Button>
      ) : null}
      {open ? <DetailText detail={parts.technical} prose={false} /> : null}
    </>
  );
}

/** A long command starts as a few lines; all of it is one tap away. */
function DetailText({ detail, prose }: { detail: string; prose: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const long = !prose && isLongAskDetail(detail);
  return (
    <>
      <pre
        data-testid="ask-detail"
        className={cn(
          "overflow-auto whitespace-pre-wrap break-words",
          prose
            ? "mt-3 max-h-72 font-sans text-body-lg leading-[1.5] text-foreground"
            : "mt-2.5 rounded-lg bg-background px-3 py-2 font-mono text-body-sm leading-[1.6] text-foreground",
          !prose && (long && !expanded ? "max-h-28 overflow-hidden" : "max-h-[60vh]"),
        )}
      >
        {detail}
      </pre>
      {long ? (
        <Button
          variant="link"
          size="sm"
          className="px-0"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? <Trans>Show less</Trans> : <Trans>Show all</Trans>}
        </Button>
      ) : null}
    </>
  );
}
