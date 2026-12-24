const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How long after a wait begins each follow-up is due; after the last one it stays quiet. */
const WAITING_REMINDER_AFTER_MS = [30 * MINUTE, 4 * HOUR, 24 * HOUR] as const;
/** A takeover request is cancelled after 30 minutes, so its follow-ups come inside that. */
const TAKEOVER_REMINDER_AFTER_MS = [10 * MINUTE, 20 * MINUTE] as const;
/** An open card, question or failure older than this leaves the waiting list. */
export const WAITING_ITEM_MAX_AGE_MS = 7 * 24 * HOUR;

/** Local hours in which no follow-up is sent; it waits for the morning. */
const QUIET_FROM_HOUR = 22;
const QUIET_UNTIL_HOUR = 8;

/** The first follow-up time still ahead of `now`, so a late pass never sends a burst. */
export function nextWaitingReminderAt(input: {
  since: Date;
  sent: number;
  now: Date;
  takeover?: boolean;
}): Date | null {
  const schedule = input.takeover ? TAKEOVER_REMINDER_AFTER_MS : WAITING_REMINDER_AFTER_MS;
  for (const after of schedule.slice(input.sent)) {
    const at = new Date(input.since.getTime() + after);
    if (at > input.now) return at;
  }
  return null;
}

function localTime(at: Date, timeZone: string): { hour: number; minute: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      minute: "numeric",
      hourCycle: "h23",
    }).formatToParts(at);
    const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return { hour: value("hour"), minute: value("minute") };
  } catch {
    return null;
  }
}

/**
 * When the night where the person is ends, or null when it is not night there. Without a saved
 * time zone there is no night to respect.
 */
export function quietHoursEnd(now: Date, timeZone: string | null | undefined): Date | null {
  if (!timeZone) return null;
  const local = localTime(now, timeZone);
  if (!local || (local.hour < QUIET_FROM_HOUR && local.hour >= QUIET_UNTIL_HOUR)) return null;
  const hours = (QUIET_UNTIL_HOUR - local.hour + 24) % 24;
  return new Date(now.getTime() + hours * HOUR - local.minute * MINUTE);
}
