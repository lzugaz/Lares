import type { ConnectorEvent } from "@lares/adapter-kit";
import { connectorToolRequiresApproval } from "@lares/core";
import { describe, expect, it } from "vitest";
import {
  accountContext,
  accountDeps,
  PUBLIC_RESOLVE,
} from "../../../integrations/accounts/account-test-support.js";
import { CalendarAccountConnector } from "./calendar-account-connector.js";
import { editEvent } from "./calendar-events.js";

const BASE = "https://dav.example.com";
const account = { email: "ada@example.com", password: "app-password", url: `${BASE}/` };
const stored = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:1",
  "DTSTAMP:20260101T000000Z",
  "DTSTART:20260504T090000Z",
  "DURATION:PT1H",
  "SUMMARY:Standup",
  "ATTENDEE:mailto:bo@example.com",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "DESCRIPTION:Reminder",
  "TRIGGER:-PT10M",
  "END:VALARM",
  "END:VEVENT",
  "END:VCALENDAR",
  "",
].join("\r\n");

const xml = (body: string) =>
  new Response(
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${body}</d:multistatus>`,
    { status: 207, headers: { "content-type": "application/xml" } },
  );
const prop = (href: string, props: string) =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;

/** Just enough of a CalDAV server for discovery, one calendar and one event. */
function server(options: { password?: string; principal?: string } = {}) {
  const writes: { method: string; url: string; body: string }[] = [];
  const hosts = new Set<string>();
  const transport = async (url: URL, init: RequestInit) => {
    hosts.add(url.hostname);
    const headers = new Headers(init.headers);
    const expected = `Basic ${Buffer.from(`ada@example.com:${options.password ?? "app-password"}`).toString("base64")}`;
    if (headers.get("authorization") !== expected) return new Response("", { status: 401 });
    const method = init.method ?? "GET";
    const body = String(init.body ?? "");
    if (url.pathname.startsWith("/.well-known")) return new Response("", { status: 404 });
    if (method === "PUT" || method === "DELETE") {
      writes.push({ method, url: url.href, body });
      return new Response(null, { status: 204 });
    }
    if (body.includes("current-user-principal"))
      return xml(
        prop(
          "/",
          `<d:current-user-principal><d:href>${options.principal ?? "/principal/"}</d:href></d:current-user-principal>`,
        ),
      );
    if (body.includes("calendar-home-set"))
      return xml(
        prop("/principal/", "<c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>"),
      );
    if (method === "PROPFIND" && url.pathname === "/home/")
      return xml(
        prop(
          "/home/work/",
          '<d:displayname>Work</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>',
        ),
      );
    if (method === "PROPFIND") return xml(prop(url.pathname, ""));
    return xml(
      prop(
        "/home/work/1.ics",
        `<d:getetag>"v1"</d:getetag><c:calendar-data>${stored}</c:calendar-data>`,
      ),
    );
  };
  return { transport, writes, hosts };
}

function setup(options?: Parameters<typeof server>[0]) {
  const fake = server(options);
  const connector = new CalendarAccountConnector(accountDeps(account), {
    transport: fake.transport,
    resolve: PUBLIC_RESOLVE,
  });
  const context = accountContext("calendar_account");
  async function run(tool: string, args: Record<string, unknown>) {
    const [definition] = (await connector.discoverTools(context)).filter(
      (entry) => entry.route?.toolName === tool,
    );
    const events: ConnectorEvent[] = [];
    for await (const event of connector.execute(
      { tool: definition!.name, args, executionId: "e", route: definition!.route },
      context,
    ))
      events.push(event);
    return events[0] as { type: string; data?: unknown; message?: string };
  }
  return { ...fake, connector, context, run };
}

const connect = {
  kind: "calendar",
  preset: "other",
  email: "ada@example.com",
  password: "app-password",
  calendarUrl: "dav.example.com",
} as const;

describe("CalendarAccountConnector", () => {
  it("asks before every calendar change", async () => {
    const { connector, context } = setup();
    const free = (await connector.discoverTools(context)).filter(
      (tool) => !connectorToolRequiresApproval(tool.name, tool.readOnly),
    );
    expect(free.map((tool) => tool.route?.toolName)).toEqual(["calendar_account_list_events"]);
  });

  it("signs in to check the account, and names bad credentials", async () => {
    const signal = new AbortController().signal;
    await expect(setup().connector.prepare(connect, signal)).resolves.toMatchObject({
      url: `${BASE}/`,
    });
    await expect(setup({ password: "other" }).connector.prepare(connect, signal)).rejects.toThrow(
      "rejected the address or password",
    );
  });

  it("never sends the password to another domain or over HTTP", async () => {
    const { connector, hosts } = setup({ principal: "https://attacker.example.net/principal/" });
    const signal = new AbortController().signal;
    await expect(connector.prepare(connect, signal)).rejects.toThrow("pointed elsewhere");
    expect([...hosts]).toEqual(["dav.example.com"]);
    await expect(
      connector.prepare({ ...connect, calendarUrl: "http://dav.example.com" }, signal),
    ).rejects.toThrow("https://");
  });

  it("lists events in a range", async () => {
    const event = await setup().run("calendar_account_list_events", {
      start: "2026-05-01",
      end: "2026-05-08",
    });
    expect(event.data).toMatchObject({
      calendars: ["Work"],
      events: [
        { id: `${BASE}/home/work/1.ics`, title: "Standup", start: "2026-05-04T09:00:00.000Z" },
      ],
    });
  });

  it("creates, updates and deletes events", async () => {
    const { run, writes } = setup();
    const created = await run("calendar_account_create_event", {
      title: "Lunch, then talk",
      start: "2026-05-05T12:00:00+02:00",
      end: "2026-05-05T13:00:00+02:00",
    });
    expect(created.data).toMatchObject({ created: true, calendar: "Work" });
    expect(writes[0]!.body).toContain("SUMMARY:Lunch\\, then talk");
    expect(writes[0]!.body).toContain("DTSTART:20260505T100000Z");
    const id = `${BASE}/home/work/1.ics`;
    await expect(
      run("calendar_account_update_event", { id, title: "Sync" }),
    ).resolves.toMatchObject({ data: { updated: true } });
    expect(writes[1]!.body).toContain("SUMMARY:Sync");
    await expect(run("calendar_account_delete_event", { id })).resolves.toMatchObject({
      data: { deleted: true },
    });
    await expect(
      run("calendar_account_delete_event", { id: "https://dav.example.com/elsewhere/1.ics" }),
    ).resolves.toMatchObject({ type: "error" });
    expect(writes.map((write) => write.method)).toEqual(["PUT", "PUT", "DELETE"]);
  });
});

describe("editEvent", () => {
  it("changes only the given fields and keeps reminders and attendees", () => {
    const edited = editEvent(stored, {
      title: "New",
      start: "2026-05-04T10:00:00Z",
      end: "2026-05-04T11:00:00Z",
    });
    expect(edited).toContain("SUMMARY:New");
    expect(edited).toContain("DTEND:20260504T110000Z");
    expect(edited).not.toContain("DURATION:PT1H");
    expect(edited).toContain("ATTENDEE:mailto:bo@example.com");
    expect(edited).toContain("DESCRIPTION:Reminder");
    expect(edited).toContain("TRIGGER:-PT10M");
  });
});
