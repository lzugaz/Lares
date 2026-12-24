import { randomUUID } from "node:crypto";
import { sliceWellFormed } from "@lares/core";
import type { IcsDateObject, IcsEvent } from "ts-ics";
import { convertIcsCalendar, generateIcsCalendar } from "ts-ics";
import { AccountError } from "../../../integrations/accounts/account-connector.js";

const MAX_NOTES_CHARS = 2_000;
const PRODID = "-//Lares//Calendar//EN";

export interface EventInput {
  title?: string;
  start?: string;
  end?: string;
  location?: string;
  notes?: string;
}

/** A date for an all-day event, otherwise an instant. A time with no offset is ambiguous. */
export function eventTime(value: string, label: string): IcsDateObject {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(date.getTime())) return { date, type: "DATE" };
  } else if (/T.*(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return { date, type: "DATE-TIME" };
  }
  throw new AccountError(`${label} must be YYYY-MM-DD or a time with its offset.`);
}

function shownTime({ date, type }: IcsDateObject): string {
  return type === "DATE" ? date.toISOString().slice(0, 10) : date.toISOString();
}

export interface CalendarEvent {
  id: string;
  calendar: string;
  title: string;
  start: string;
  end?: string;
  location?: string;
  notes?: string;
  repeats?: boolean;
}

/** The events in one stored object; one that cannot be parsed is left out. */
export function readEvents(data: string, id: string, calendar: string): CalendarEvent[] {
  let events: IcsEvent[];
  try {
    events = convertIcsCalendar(undefined, data).events ?? [];
  } catch {
    return [];
  }
  return events.map((event) => ({
    id,
    calendar,
    title: event.summary ?? "",
    start: shownTime(event.start),
    ...(event.end ? { end: shownTime(event.end) } : {}),
    ...(event.location ? { location: event.location } : {}),
    ...(event.description ? { notes: sliceWellFormed(event.description, MAX_NOTES_CHARS) } : {}),
    ...(event.recurrenceRule || event.recurrenceId ? { repeats: true } : {}),
  }));
}

export function newEvent(
  input: Required<Pick<EventInput, "title" | "start" | "end">> & EventInput,
) {
  const uid = randomUUID();
  const { start, end } = ordered(input.start, input.end);
  const data = generateIcsCalendar({
    version: "2.0",
    prodId: PRODID,
    events: [
      {
        uid,
        stamp: { date: new Date() },
        start: plain(start),
        end: plain(end),
        summary: input.title,
        ...(input.location ? { location: input.location } : {}),
        ...(input.notes ? { description: input.notes } : {}),
      },
    ],
  });
  return { filename: `${uid}.ics`, data };
}

/** A time is the default value type, which some servers refuse to see spelled out. */
function plain({ date, type }: IcsDateObject): IcsDateObject {
  return type === "DATE" ? { date, type } : { date };
}

function ordered(start: string, end: string) {
  const from = eventTime(start, "start");
  const to = eventTime(end, "end");
  if (from.type !== to.type) throw new AccountError("start and end must be the same kind.");
  if (to.date <= from.date) throw new AccountError("end must be after start.");
  return { start: from, end: to };
}

/**
 * Rewrites only the changed lines of the series' own VEVENT, so attendees, reminders, rules and
 * whatever else the calendar stored stay as they were.
 */
export function editEvent(data: string, input: EventInput): string {
  const lines = data.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const [from, to] = masterEvent(lines);
  const current = readEvents(data, "", "").find((event) => event.title !== undefined);
  const changes = new Map<string, string>();
  if (input.title !== undefined) changes.set("SUMMARY", `SUMMARY:${escapeText(input.title)}`);
  if (input.location !== undefined)
    changes.set("LOCATION", `LOCATION:${escapeText(input.location)}`);
  if (input.notes !== undefined)
    changes.set("DESCRIPTION", `DESCRIPTION:${escapeText(input.notes)}`);
  if (input.start !== undefined || input.end !== undefined) {
    const start = input.start ?? current?.start;
    const end = input.end ?? current?.end;
    if (!start || !end) throw new AccountError("Give both start and end.");
    const times = ordered(start, end);
    changes.set("DTSTART", timeLine("DTSTART", times.start));
    changes.set("DTEND", timeLine("DTEND", times.end));
    changes.set("DURATION", "");
  }
  changes.set("DTSTAMP", timeLine("DTSTAMP", { date: new Date(), type: "DATE-TIME" }));

  const event: string[] = [];
  const written = new Set<string>();
  // Reminders nest their own DESCRIPTION and DURATION, which are not the event's.
  let depth = 0;
  for (const line of lines.slice(from + 1, to)) {
    if (line.startsWith("BEGIN:")) depth += 1;
    const name = depth ? undefined : line.slice(0, line.search(/[;:]/)).toUpperCase();
    if (line.startsWith("END:")) depth -= 1;
    if (name && changes.has(name)) {
      if (!written.has(name) && changes.get(name)) event.push(changes.get(name)!);
      written.add(name);
    } else event.push(line);
  }
  for (const [name, line] of changes) if (line && !written.has(name)) event.unshift(line);
  return [...lines.slice(0, from + 1), ...event, ...lines.slice(to)].map(foldLine).join("\r\n");
}

/** The line range of the VEVENT that is not an exception to a repeating one. */
function masterEvent(lines: string[]): [number, number] {
  let start = -1;
  for (const [index, line] of lines.entries()) {
    if (line === "BEGIN:VEVENT") start = index;
    else if (line === "END:VEVENT" && start >= 0) {
      if (!lines.slice(start, index).some((entry) => entry.startsWith("RECURRENCE-ID")))
        return [start, index];
      start = -1;
    }
  }
  throw new AccountError("This event can't be edited.");
}

function timeLine(name: string, { date, type }: IcsDateObject): string {
  const stamp = date.toISOString().replace(/[-:]|\.\d{3}/g, "");
  return type === "DATE" ? `${name};VALUE=DATE:${stamp.slice(0, 8)}` : `${name}:${stamp}`;
}

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** RFC 5545 lines are at most 75 octets; continuations start with a space. */
function foldLine(line: string): string {
  const parts: string[] = [];
  let part = "";
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 74) {
      parts.push(part);
      part = "";
      bytes = 0;
    }
    part += char;
    bytes += size;
  }
  parts.push(part);
  return parts.join("\r\n ");
}
