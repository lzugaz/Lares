import type { Bot, ComputerStatus } from "@lares/contracts";
import { COMPUTER_SIZE_SPECS } from "@lares/contracts";
import { t } from "@lingui/core/macro";

type ComputerListTarget = {
  /** The bot the computer is read and acted on through. */
  botId: string;
  mode: "team" | "dedicated";
  botNames: string[];
};

/** One entry per computer: the Team Computer once, then each bot's own. */
export function computerListTargets(
  bots: ReadonlyArray<Pick<Bot, "id" | "name" | "computerMode">>,
): ComputerListTarget[] {
  const team = bots.filter((bot) => bot.computerMode !== "dedicated");
  const own = bots.filter((bot) => bot.computerMode === "dedicated");
  const [first] = team;
  return [
    ...(first
      ? [{ botId: first.id, mode: "team" as const, botNames: team.map((bot) => bot.name) }]
      : []),
    ...own.map((bot) => ({ botId: bot.id, mode: "dedicated" as const, botNames: [bot.name] })),
  ];
}

const STATE_ORDER: Record<ComputerStatus["state"], number> = {
  running: 0,
  booting: 1,
  error: 2,
  suspended: 3,
  stopped: 3,
};

export function compareComputerStates(a?: ComputerStatus, b?: ComputerStatus): number {
  return (a ? STATE_ORDER[a.state] : 4) - (b ? STATE_ORDER[b.state] : 4);
}

/** Only a cloud or server computer that is up can be stopped from a list. */
export function canStopComputer(status: ComputerStatus): boolean {
  return status.state === "running" && !status.runsOnUserMachine;
}

function runningFor(since: string, now: number): string {
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  if (total === 0) return t`Running`;
  if (days > 0) return t`Running for ${days} d ${hours} h`;
  if (hours > 0) return t`Running for ${hours} h ${minutes} min`;
  return t`Running for ${minutes} min`;
}

function stateText(status: ComputerStatus, now: number): string {
  if (status.runsOnUserMachine) return t`Your computer`;
  switch (status.state) {
    case "running":
      return status.runningSince ? runningFor(status.runningSince, now) : t`Running`;
    case "booting":
      return t`Starting`;
    case "error":
      return t`Not responding`;
    default:
      return t`Asleep`;
  }
}

/** Status, how long it has run, and the resources known about it, on one line. */
export function computerSummary(status: ComputerStatus, now: number): string {
  const parts = [stateText(status, now)];
  if (status.runningSize) {
    const { vcpus, memoryGb } = COMPUTER_SIZE_SPECS[status.runningSize];
    parts.push(t`${vcpus} vCPU, ${memoryGb} GB`);
  }
  const percent = status.diskUsedPercent;
  if (percent !== undefined) parts.push(t`Disk ${percent}% full`);
  return parts.join(" · ");
}
