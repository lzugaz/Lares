import type { AccountKind, ConnectAccountInput } from "@lares/contracts";
import { ConnectionSetupError, OTHER_ACCOUNT_PRESET } from "@lares/contracts";
import type { DAVCalendar, DAVClient } from "tsdav";
import type { AccountConnectorDeps } from "../../../integrations/accounts/account-connector.js";
import {
  AccountConnector,
  AccountError,
} from "../../../integrations/accounts/account-connector.js";
import { CALENDAR_PRESETS } from "../../../integrations/accounts/account-presets.js";
import type { CalDavFetchOptions } from "./caldav-fetch.js";
import { createCalDavFetch } from "./caldav-fetch.js";
import { CALENDAR_ACCOUNT_TOOLS } from "./calendar-account.tool-definition.js";
import type { EventInput } from "./calendar-events.js";
import { editEvent, eventTime, newEvent, readEvents } from "./calendar-events.js";

type CalendarAccount = { email: string; password: string; url: string };

const MAX_RANGE_DAYS = 366;
const MAX_EVENTS = 100;

export class CalendarAccountConnector extends AccountConnector<CalendarAccount> {
  readonly kind: AccountKind = "calendar";
  protected readonly appName = "Other calendar account";
  protected readonly appDescription = "Search events and schedule meetings.";
  protected readonly tools = CALENDAR_ACCOUNT_TOOLS;

  constructor(
    deps: AccountConnectorDeps,
    private readonly network: Omit<CalDavFetchOptions, "allowPrivate"> = {},
  ) {
    super(deps);
  }

  async prepare(input: ConnectAccountInput, signal: AbortSignal): Promise<CalendarAccount> {
    const preset = CALENDAR_PRESETS.find(({ id }) => id === input.preset);
    if (!preset) throw new ConnectionSetupError("Choose your calendar provider.");
    if (preset.unsupported)
      throw new ConnectionSetupError("This calendar doesn't accept app passwords.");
    const custom = preset.id === OTHER_ACCOUNT_PRESET;
    const url = calendarUrl(custom ? input.calendarUrl : preset.url);
    const password = custom ? input.password : input.password.replace(/\s+/g, "");
    const account = { email: input.email, password, url: url.href };
    await this.check(url.hostname, password, signal, (limit) =>
      this.session(account, limit, async (_client, calendars) => {
        if (!calendars.length) throw new ConnectionSetupError("No calendars were found there.");
      }),
    );
    return account;
  }

  private async session<T>(
    account: CalendarAccount,
    signal: AbortSignal,
    run: (client: DAVClient, calendars: DAVCalendar[]) => Promise<T>,
  ): Promise<T> {
    const { DAVClient } = await import("tsdav");
    const connection = createCalDavFetch(new URL(account.url), signal, {
      ...this.network,
      allowPrivate: this.deps.allowPrivateEndpoint,
    });
    try {
      const client = new DAVClient({
        serverUrl: account.url,
        credentials: { username: account.email, password: account.password },
        authMethod: "Basic",
        defaultAccountType: "caldav",
        fetch: connection.fetch,
      });
      await client.login();
      const calendars = (await client.fetchCalendars()).filter(
        (calendar) => !calendar.components || calendar.components.includes("VEVENT"),
      );
      return await run(client, calendars);
    } finally {
      await connection.close();
    }
  }

  protected async invoke(
    account: CalendarAccount,
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const input = eventInput(args);
    return this.session(account, signal, async (client, calendars) => {
      switch (tool) {
        case "calendar_account_list_events":
          return listEvents(client, calendars, input);
        case "calendar_account_create_event":
          return createEvent(client, calendars, args.calendar, input);
        case "calendar_account_update_event":
        case "calendar_account_delete_event": {
          const stored = await storedEvent(client, calendars, args.id);
          const response =
            tool === "calendar_account_delete_event"
              ? await client.deleteCalendarObject({ calendarObject: stored })
              : await client.updateCalendarObject({
                  calendarObject: { ...stored, data: editEvent(String(stored.data), input) },
                });
          assertSaved(response);
          return tool === "calendar_account_delete_event"
            ? { deleted: true }
            : { updated: true, id: stored.url };
        }
        default:
          throw new AccountError(`Unknown calendar tool ${tool}`);
      }
    });
  }
}

function calendarUrl(value: string | undefined): URL {
  const typed = value?.trim();
  if (!typed) throw new ConnectionSetupError("Enter the calendar server address.");
  const url = URL.parse(typed.includes("://") ? typed : `https://${typed}`);
  if (url?.protocol !== "https:" || url.username || url.password)
    throw new ConnectionSetupError("Enter an https:// calendar address without a password in it.");
  return url;
}

function eventInput(args: Record<string, unknown>): EventInput {
  const input: EventInput = {};
  for (const key of ["title", "start", "end", "location", "notes"] as const)
    if (typeof args[key] === "string") input[key] = args[key];
  return input;
}

function calendarName({ displayName, url }: DAVCalendar): string {
  return typeof displayName === "string" && displayName ? displayName : url;
}

async function listEvents(client: DAVClient, calendars: DAVCalendar[], input: EventInput) {
  if (!input.start || !input.end) throw new AccountError("Give a start and an end.");
  const start = eventTime(input.start, "start").date;
  const end = eventTime(input.end, "end").date;
  const days = (end.getTime() - start.getTime()) / 86_400_000;
  if (!(days > 0 && days <= MAX_RANGE_DAYS))
    throw new AccountError(`Ask for a range of up to ${MAX_RANGE_DAYS} days.`);
  const found = await Promise.all(
    calendars.map(async (calendar) => {
      const objects = await client.fetchCalendarObjects({
        calendar,
        timeRange: { start: start.toISOString(), end: end.toISOString() },
        expand: true,
        urlFilter: () => true,
      });
      return objects.flatMap((object) =>
        readEvents(String(object.data ?? ""), object.url, calendarName(calendar)),
      );
    }),
  );
  const events = found.flat().sort((a, b) => a.start.localeCompare(b.start));
  return {
    calendars: calendars.map(calendarName),
    events: events.slice(0, MAX_EVENTS),
    ...(events.length > MAX_EVENTS ? { truncated: true } : {}),
  };
}

async function createEvent(
  client: DAVClient,
  calendars: DAVCalendar[],
  name: unknown,
  { title, start, end, ...rest }: EventInput,
) {
  const calendar =
    typeof name === "string" && name
      ? calendars.find((entry) => calendarName(entry).toLowerCase() === name.toLowerCase())
      : calendars[0];
  if (!calendar)
    throw new AccountError(`Choose one of: ${calendars.map(calendarName).join(", ")}.`);
  if (!title || !start || !end) throw new AccountError("Give a title, a start and an end.");
  const { filename, data } = newEvent({ ...rest, title, start, end });
  assertSaved(await client.createCalendarObject({ calendar, filename, iCalString: data }));
  return {
    created: true,
    id: new URL(filename, calendar.url.endsWith("/") ? calendar.url : `${calendar.url}/`).href,
    calendar: calendarName(calendar),
  };
}

/** Only an object inside one of the person's own calendars can be changed. */
async function storedEvent(client: DAVClient, calendars: DAVCalendar[], id: unknown) {
  const url = typeof id === "string" ? URL.parse(id) : null;
  const calendar =
    url &&
    calendars.find((entry) =>
      url.href.startsWith(entry.url.endsWith("/") ? entry.url : `${entry.url}/`),
    );
  if (!url || !calendar) throw new AccountError("Use an event id from the event list.");
  const [stored] = await client.fetchCalendarObjects({
    calendar,
    objectUrls: [url.href],
    urlFilter: () => true,
  });
  if (!stored?.data) throw new AccountError("That event no longer exists.");
  return stored;
}

function assertSaved(response: Response): void {
  if (response.ok) return;
  throw new AccountError(
    response.status === 412
      ? "The event changed meanwhile. List events again."
      : `The calendar server refused the change (${response.status}).`,
  );
}
