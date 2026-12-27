import { activityPreview } from "@lares/i18n/activity";
import { SectionHeading } from "@lares/ui-web";
import { Trans } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSpaceQueries } from "../../lib/query/query";

const ROWS = 4;

/** What the assistant finished lately, so its work can be read without opening Activity. */
export function RecentWorkSection({ botId }: { botId: string }) {
  const queries = useSpaceQueries();
  const { data } = useQuery(
    queries.runs.list.queryOptions({
      input: { filter: "recent", status: "completed", chats: { bots: [botId], groups: [] } },
      refetchOnMount: "always",
    }),
  );
  const rows = (data?.runs ?? [])
    .map((run) => ({ run, preview: activityPreview(run) }))
    .filter(({ preview }) => preview)
    .slice(0, ROWS);
  if (!rows.length) return null;
  return (
    <section className="mt-6" data-testid="bot-recent-work">
      <SectionHeading variant="label" className="mb-2 flex min-h-6 items-center">
        <Trans>Recently done</Trans>
      </SectionHeading>
      <ul className="rounded-xl bg-muted/50 px-4 py-2">
        {rows.map(({ run, preview }) => (
          <li key={run.runId} className="flex items-baseline gap-3 py-1.5">
            <span dir="auto" className="min-w-0 flex-1 truncate text-body text-foreground">
              {preview}
            </span>
            <span className="shrink-0 text-label text-muted-foreground">
              {formatRelativeTime(run.updatedAt)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
