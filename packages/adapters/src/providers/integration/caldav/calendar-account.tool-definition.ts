import type { ConnectorTool } from "@lares/adapter-kit";

const when =
  "ISO 8601 with offset, such as 2026-05-04T09:00:00+02:00, or YYYY-MM-DD for an all-day event.";
const fields = {
  title: { type: "string" },
  start: { type: "string", description: when },
  end: { type: "string", description: `${when} An all-day end is the day after the last day.` },
  location: { type: "string" },
  notes: { type: "string" },
};
const id = { type: "string", description: "Event id from calendar_account_list_events." };

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  readOnly: boolean,
): ConnectorTool {
  return {
    name,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    readOnly,
  };
}

export const CALENDAR_ACCOUNT_TOOLS: readonly ConnectorTool[] = [
  tool(
    "calendar_account_list_events",
    "List the person's calendar events between two times, and their calendar names.",
    {
      start: { type: "string", description: when },
      end: { type: "string", description: when },
    },
    ["start", "end"],
    true,
  ),
  tool(
    "calendar_account_create_event",
    "Create a calendar event.",
    { ...fields, calendar: { type: "string", description: "Calendar name. Default the first." } },
    ["title", "start", "end"],
    false,
  ),
  tool(
    "calendar_account_update_event",
    "Change an event. Only the given fields change; on a repeating event, every occurrence.",
    { id, ...fields },
    ["id"],
    false,
  ),
  tool(
    "calendar_account_delete_event",
    "Delete an event; on a repeating event, every occurrence.",
    { id },
    ["id"],
    false,
  ),
];
