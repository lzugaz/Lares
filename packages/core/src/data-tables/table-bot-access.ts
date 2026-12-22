import type { DataTableBotPermission } from "@lares/contracts";

type Entry = { botId: string; permission: string };

/** An entry for the bot wins, even "none"; without one the table's default applies. */
export function botTablePermission(
  defaultAccess: string | null,
  entries: readonly Entry[],
  botId: string,
): DataTableBotPermission | null {
  const entry = entries.find((item) => item.botId === botId);
  const permission = entry ? entry.permission : defaultAccess;
  return permission === "read" || permission === "write" ? permission : null;
}
