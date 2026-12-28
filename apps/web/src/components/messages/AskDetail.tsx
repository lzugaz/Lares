import { isLongAskDetail } from "@lares/core";
import { Button, cn } from "@lares/ui-web";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";

/** A card's command or note. A long command starts as a few lines; all of it is one tap away. */
export function AskDetail({ detail, prose }: { detail: string; prose: boolean }) {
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
