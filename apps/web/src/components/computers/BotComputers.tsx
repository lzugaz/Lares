import type { ComputerStatus } from "@lares/contracts";
import {
  canStopComputer,
  compareComputerStates,
  computerListTargets,
  computerSummary,
} from "@lares/i18n/computer-list";
import { computerLabel } from "@lares/i18n/computer-usage";
import { Button, toast } from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import { SettingsGroup, SettingsRow } from "../settings/SettingsRows";

/** The computers this Space's bots work on, read on opening and on coming back to the window. */
export function BotComputers() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const navigate = useNavigate();
  const bots = useQuery(queries.bots.list.queryOptions());
  const targets = computerListTargets(bots.data ?? []);
  const statuses = useQueries({
    queries: targets.map((target) => ({
      ...queries.computer.status.queryOptions({ input: { botId: target.botId } }),
      refetchOnMount: "always" as const,
      refetchOnWindowFocus: "always" as const,
    })),
  });
  const stop = useSave({
    save: (botId: string) => rpc.computer.stop({ botId }),
    stale: targets.map((target) =>
      queries.computer.status.queryKey({ input: { botId: target.botId } }),
    ),
    onFailed: (error) => {
      toast.error(errorText(error, t`Could not stop`));
    },
  });
  // A computer no bot has started yet does not exist to be listed.
  const rows = targets
    .map((target, index) => ({ target, status: statuses[index]?.data as ComputerStatus }))
    .filter((row) => row.status?.computerId)
    .sort((a, b) => compareComputerStates(a.status, b.status));
  if (rows.length === 0) return null;
  const now = Date.now();
  return (
    <SettingsGroup title={<Trans>Bot computers</Trans>} data-testid="bot-computers">
      {rows.map(({ target, status }) => {
        const [name = ""] = target.botNames;
        const label = computerLabel(target.mode, name);
        return (
          <SettingsRow
            key={status.computerId}
            label={<span dir="auto">{label}</span>}
            description={
              <>
                <span className="block">{computerSummary(status, now)}</span>
                {target.mode === "team" ? (
                  <span className="block truncate" dir="auto">
                    {target.botNames.join(", ")}
                  </span>
                ) : null}
              </>
            }
            control={
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t`Open chat with ${target.botNames[0]}`}
                  onClick={() => navigate(`/app/${target.botId}`)}
                >
                  <Trans>Chat</Trans>
                </Button>
                {canStopComputer(status) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t`Stop ${label}`}
                    disabled={stop.pending}
                    onClick={() => stop.run(target.botId)}
                  >
                    <Trans>Stop</Trans>
                  </Button>
                ) : null}
              </div>
            }
          />
        );
      })}
    </SettingsGroup>
  );
}
