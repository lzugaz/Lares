import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { spaceChanged } from "../../../lib/query/space-changes";
import { PanelSection, SettingsCard } from "./bot-settings-sections";

/** The tables this bot records into by default; hidden when it has no table it could edit. */
export function BotLinkedTables({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const tables = useQuery(queries.tables.forBot.queryOptions({ input: { botId } }));
  const save = useSave({
    save: async (input: { tableId: string; linked: boolean }, client) =>
      client.tables.setLink({ botId, ...input }),
    failed: t`Could not change the link`,
    onSaved: () => void spaceChanged("tables"),
  });
  if (!tables.data?.length) return null;
  const linked = tables.data.filter((table) => table.linked);
  const others = tables.data.filter((table) => !table.linked);
  return (
    <PanelSection
      label={<Trans>Linked tables</Trans>}
      action={
        others.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t`Link a table`}
              disabled={save.pending}
              render={<Button variant="ghost" size="icon-xs" />}
            >
              <Plus className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {others.map((table) => (
                <DropdownMenuItem
                  key={table.id}
                  onClick={() => save.run({ tableId: table.id, linked: true })}
                >
                  <span className="truncate">{table.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null
      }
    >
      {linked.length ? (
        <SettingsCard>
          {linked.map((table) => (
            <div key={table.id} className="flex min-h-12 items-center justify-between gap-3">
              <Link
                to={`/app/tables/${encodeURIComponent(table.id)}`}
                className="min-w-0 truncate text-body hover:underline"
              >
                {table.name}
              </Link>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground"
                aria-label={t`Unlink ${table.name}`}
                disabled={save.pending}
                onClick={() => save.run({ tableId: table.id, linked: false })}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          ))}
        </SettingsCard>
      ) : null}
    </PanelSection>
  );
}
