import type { DataTable } from "@lares/contracts";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link2 } from "lucide-react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { spaceChanged } from "../../lib/query/space-changes";

/** Which bots record this kind of data here by default. Only bots that can edit can be linked. */
export function LinkedBotsMenu({ table }: { table: DataTable }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const bots = useQuery(queries.bots.list.queryOptions());
  const access = useQuery(queries.tables.botAccess.queryOptions({ input: { tableId: table.id } }));
  const save = useSave({
    save: async (input: { botId: string; linked: boolean }, client) =>
      client.tables.setLink({ tableId: table.id, ...input }),
    failed: t`Could not change the link`,
    onSaved: () => void spaceChanged("tables"),
  });
  const linked = access.data?.linkedBotIds ?? [];
  const names = (bots.data ?? []).filter((bot) => linked.includes(bot.id)).map((bot) => bot.name);
  const canEdit = (botId: string) =>
    (access.data?.bots.find((entry) => entry.botId === botId)?.permission ??
      access.data?.defaultAccess) === "write";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t`Linked bots`}
        render={<Button variant="ghost" size="sm" />}
      >
        <Link2 data-icon="inline-start" aria-hidden="true" />
        <span className="max-w-40 truncate">
          {names.length ? names.join(", ") : <Trans>Link a bot</Trans>}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <Trans>Bots that save records here</Trans>
          </DropdownMenuLabel>
          {(bots.data ?? []).map((bot) => (
            <DropdownMenuCheckboxItem
              key={bot.id}
              checked={linked.includes(bot.id)}
              disabled={!access.data || save.pending || !canEdit(bot.id)}
              onCheckedChange={(checked) => save.run({ botId: bot.id, linked: checked })}
            >
              <span className="min-w-0 flex-1 truncate">{bot.name}</span>
              {access.data && !canEdit(bot.id) ? (
                <span className="text-muted-foreground">
                  <Trans>Can't edit</Trans>
                </span>
              ) : null}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
