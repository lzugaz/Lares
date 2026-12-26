/** Open-work items a bot's settings show before Show more. */
export const OPEN_WORK_PREVIEW_COUNT = 5;

/**
 * The open-work items a bot's settings list: the first few still open, then with Show more
 * every open item followed by the parked ones.
 */
export function shownOpenWork<T extends { status: string }>(
  items: readonly T[],
  all: boolean,
): T[] {
  const open = items.filter((item) => item.status !== "parked");
  return all
    ? [...open, ...items.filter((item) => item.status === "parked")]
    : open.slice(0, OPEN_WORK_PREVIEW_COUNT);
}

type MaybeGoal = { steps?: readonly unknown[] };

/** Open work with a plan is a goal, shown with its progress instead of among the plain items. */
export function isGoal(item: MaybeGoal): boolean {
  return Boolean(item.steps?.length);
}

/** Goals in progress first, then the paused ones. */
export function orderedGoals<T extends { status: string }>(goals: readonly T[]): T[] {
  return [
    ...goals.filter((goal) => goal.status !== "parked"),
    ...goals.filter((goal) => goal.status === "parked"),
  ];
}
