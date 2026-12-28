import type { WaitingEntry } from "@lares/contracts";
import { BotAvatar } from "@lares/ui-web";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { formatRelativeTime } from "../../../lib/locale/relative-time";
import { useSpaceQueries } from "../../../lib/query/query";
import { ActivitySection } from "../../space/ActivityList";

const NONE: WaitingEntry[] = [];

/** What a bot is waiting on the person for, in a few words. */
export function useWaitingNeedLabel() {
  const { t } = useLingui();
  return ({ need, detail }: WaitingEntry) => {
    switch (need) {
      case "approval":
        return t`Needs your approval`;
      case "answer":
        return detail || t`Has a question`;
      case "signin":
        return t`Needs you to sign in`;
      case "takeover":
        return t`Needs you to take over`;
      case "connect":
        return detail ? t`Connect ${detail}` : t`Needs a connection`;
      case "reply":
        return t`Waiting for your reply`;
      case "failure":
        return t`Failed`;
    }
  };
}

/** Everything a bot needs the person for, across their Spaces. Hidden when nothing does. */
export function WaitingList({
  toggledSections,
  onToggleSection,
  onOpen,
}: {
  toggledSections: ReadonlySet<string>;
  onToggleSection: (key: string) => void;
  onOpen: (entry: WaitingEntry) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const entries =
    useQuery(queries.waiting.list.queryOptions({ refetchOnWindowFocus: "always" })).data?.entries ??
    NONE;
  const need = useWaitingNeedLabel();
  if (!entries.length) return null;
  return (
    <div data-testid="waiting-list">
      <ActivitySection
        title={t`Waiting on you`}
        count={entries.length}
        open={!toggledSections.has("waiting")}
        onToggle={() => onToggleSection("waiting")}
      >
        {entries.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => onOpen(entry)}
            className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start hover:bg-accent"
          >
            <BotAvatar
              identity={entry.botId}
              color={entry.botColor}
              avatarSet={entry.botAvatarSet}
              size={28}
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-body font-medium text-foreground">
                  {entry.botName}
                </span>
                <span className="shrink-0 text-label text-muted-foreground/80">
                  {formatRelativeTime(entry.since)}
                </span>
              </span>
              <span className="block truncate text-body-sm text-muted-foreground">
                {need(entry)}
              </span>
            </span>
          </button>
        ))}
      </ActivitySection>
    </div>
  );
}
