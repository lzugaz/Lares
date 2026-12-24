import type { ConnectorEvent } from "@lares/adapter-kit";
import { connectorToolRequiresApproval, resolveActionApprovalDetail } from "@lares/core";
import { describe, expect, it, vi } from "vitest";
import {
  accountContext,
  accountDeps,
  PUBLIC_RESOLVE,
} from "../../../integrations/accounts/account-test-support.js";
import { checkRoutineWatch, firstToolReading } from "../../../routines/routine-watch.js";
import { EmailAccountConnector } from "./email-account-connector.js";
import type { ImapClient, MailTransports } from "./mail-session.js";

const account = {
  email: "ada@example.com",
  password: "app-password",
  imap: { host: "imap.example.com", port: 993 },
  smtp: { host: "smtp.example.com", port: 587 },
};
const source = Buffer.from(
  "From: Bo <bo@example.com>\r\nTo: ada@example.com\r\nSubject: Hi\r\n" +
    "Message-ID: <1@example.com>\r\nContent-Type: text/html\r\n\r\n<p>Lunch &amp; notes?</p>",
);

function fakes(options: { rejectSignIn?: boolean } = {}) {
  const imap = {
    connect: vi.fn(async () => {
      if (options.rejectSignIn)
        throw Object.assign(new Error("app-password rejected"), { authenticationFailed: true });
    }),
    logout: vi.fn(async () => undefined),
    close: vi.fn(),
    list: vi.fn(async () => [
      { path: "INBOX", name: "INBOX" },
      { path: "Entwürfe", name: "Entwürfe", specialUse: "\\Drafts" },
      { path: "Sent", name: "Sent", specialUse: "\\Sent" },
      { path: "Archive", name: "Archive", specialUse: "\\Archive" },
    ]),
    getMailboxLock: vi.fn(async () => ({ path: "INBOX", release: vi.fn() })),
    search: vi.fn(async () => [3, 1, 2]),
    fetchAll: vi.fn(async (range: number[]) =>
      range.map((uid) => ({ uid, envelope: { subject: `m${uid}` }, flags: new Set(["\\Seen"]) })),
    ),
    fetchOne: vi.fn(async () => ({ source })),
    append: vi.fn(async () => ({ destination: "x" })),
    messageMove: vi.fn(async () => ({ destination: "Archive" })),
    messageFlagsAdd: vi.fn(async () => true),
    messageFlagsRemove: vi.fn(async () => true),
  };
  const smtp = {
    verify: vi.fn(async () => true),
    sendMail: vi.fn(async () => ({})),
    close: vi.fn(),
  };
  const imapFactory = vi.fn(async () => imap as unknown as ImapClient);
  const smtpFactory = vi.fn(async () => smtp);
  const transports: MailTransports = { imap: imapFactory, smtp: smtpFactory };
  return { imap, smtp, imapFactory, smtpFactory, transports };
}

function setup(options?: Parameters<typeof fakes>[0]) {
  const fake = fakes(options);
  const connector = new EmailAccountConnector(
    accountDeps(account),
    fake.transports,
    PUBLIC_RESOLVE,
  );
  const context = accountContext("email_account");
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

describe("EmailAccountConnector", () => {
  it("offers reads freely and asks before anything that writes", async () => {
    const { connector, context } = setup();
    const tools = await connector.discoverTools(context);
    const free = tools.filter((t) => !connectorToolRequiresApproval(t.name, t.readOnly));
    expect(free.map((t) => t.route?.toolName)).toEqual([
      "email_account_search_email",
      "email_account_list_folders",
      "email_account_read_email",
    ]);
    const send = tools.find((t) => t.route?.toolName === "email_account_send_email")!;
    const decision = resolveActionApprovalDetail({
      toolName: send.name,
      connectorKind: "email_account",
      readOnly: send.readOnly,
      rules: [{ effect: "deny", matchKind: "category", matchValue: "email" }],
    });
    expect(decision.decision).toBe("deny");
  });

  it("lists the newest messages within the limit over verified TLS", async () => {
    const { run, imapFactory } = setup();
    const event = await run("email_account_search_email", { limit: 2 });
    expect(event.data).toMatchObject({ total: 3, messages: [{ uid: 3 }, { uid: 2 }] });
    expect(imapFactory).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "93.184.216.34",
        servername: "imap.example.com",
        secure: true,
        logger: false,
      }),
    );
  });

  it("reads an HTML message as text", async () => {
    const { run } = setup();
    await expect(run("email_account_read_email", { uid: 2 })).resolves.toMatchObject({
      data: { subject: "Hi", body: "Lunch & notes?", message_id: "<1@example.com>" },
    });
  });

  it("saves a draft to the Drafts folder without sending", async () => {
    const { run, imap, smtp } = setup();
    await run("email_account_create_draft", { to: "bo@example.com", subject: "s", body: "b" });
    expect(imap.append).toHaveBeenCalledWith("Entwürfe", expect.any(Buffer), ["\\Draft", "\\Seen"]);
    expect(smtp.sendMail).not.toHaveBeenCalled();
  });

  it("sends over STARTTLS and keeps a copy in Sent", async () => {
    const { run, smtp, smtpFactory, imap } = setup();
    const event = await run("email_account_send_email", {
      to: "bo@example.com",
      cc: "cy@example.com",
      subject: "s",
      body: "b",
    });
    expect(event.data).toMatchObject({ sent: true });
    expect(smtpFactory).toHaveBeenCalledWith(
      expect.objectContaining({ secure: false, requireTLS: true }),
    );
    expect(smtp.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        envelope: { from: "ada@example.com", to: "bo@example.com, cy@example.com" },
      }),
    );
    expect(imap.append).toHaveBeenCalledWith("Sent", expect.any(Buffer), ["\\Seen"]);
  });

  it("moves to the mailbox's archive folder and marks read", async () => {
    const { run, imap } = setup();
    await run("email_account_move_email", { uid: 2, to: "archive" });
    expect(imap.messageMove).toHaveBeenCalledWith("2", "Archive", { uid: true });
    await run("email_account_mark_email", { uid: 2, read: true });
    expect(imap.messageFlagsAdd).toHaveBeenCalledWith("2", ["\\Seen"], { uid: true });
  });

  it("names bad credentials plainly without repeating the password", async () => {
    const { connector, run } = setup({ rejectSignIn: true });
    const failure = connector.prepare(
      { kind: "email", preset: "gmail", email: "ada@gmail.com", password: "app-password" },
      new AbortController().signal,
    );
    await expect(failure).rejects.toThrow("Use an app password");
    const event = await run("email_account_search_email", {});
    expect(event.type).toBe("error");
    expect(event.message).not.toContain("app-password");
  });

  it("uses the known servers for a preset and refuses Outlook", async () => {
    const { connector } = setup();
    const signal = new AbortController().signal;
    const gmail = { kind: "email", email: "ada@gmail.com" } as const;
    await expect(
      connector.prepare({ ...gmail, preset: "gmail", password: "abcd efgh" }, signal),
    ).resolves.toMatchObject({
      password: "abcdefgh",
      imap: { host: "imap.gmail.com", port: 993 },
      smtp: { host: "smtp.gmail.com", port: 465 },
    });
    await expect(
      connector.prepare({ ...gmail, preset: "outlook", password: "x" }, signal),
    ).rejects.toThrow("Outlook");
  });

  it("matches any of several senders instead of their joined text", async () => {
    const { run, imap } = setup();
    for (const from of ["bo@example.com, bo@work.example", "bo@example.com OR bo@work.example"]) {
      await run("email_account_search_email", { from });
      expect(imap.search).toHaveBeenLastCalledWith(
        { or: [{ from: "bo@example.com" }, { from: "bo@work.example" }] },
        { uid: true },
      );
    }
    await run("email_account_search_email", { from: "bo@example.com" });
    expect(imap.search).toHaveBeenLastCalledWith({ from: "bo@example.com" }, { uid: true });
  });

  it("tells a new watch about a reply already there, then starts on the next one", async () => {
    const { connector, context, imap } = setup();
    imap.search.mockResolvedValue([7]);
    const prisma = {
      connection: {
        findMany: vi.fn(async () => [
          {
            id: "connection",
            connectorId: "email_account",
            provider: "email_account",
            displayName: "ada@example.com",
            providerRef: "secret",
            status: "connected",
          },
        ]),
      },
      actionApprovalRule: { findMany: vi.fn(async () => []) },
      userActionApprovalRule: { findMany: vi.fn(async () => []) },
      spaceSettingOverride: { findUnique: vi.fn(async () => null) },
      spacePolicy: { findUnique: vi.fn(async () => null) },
      space: { findFirst: vi.fn(async () => null) },
    } as never;
    const [tool] = (await connector.discoverTools(context)).filter(
      (entry) => entry.route?.toolName === "email_account_search_email",
    );
    const routine = {
      id: "r",
      spaceId: context.spaceId,
      userId: context.userId,
      botId: context.botId!,
      watch: { kind: "tool", tool: tool!.name, args: { from: "bo@example.com" }, track: ["uid"] },
      watchState: null as unknown,
    };
    const deps = { prisma, connector } as unknown as Parameters<typeof checkRoutineWatch>[0];
    const first = await firstToolReading(deps, routine, new Date());
    expect(first.alreadyThere).toBe(1);
    routine.watchState = first.state;
    await expect(checkRoutineWatch(deps, routine)).resolves.toMatchObject({ changed: false });
    imap.search.mockResolvedValue([7, 9]);
    await expect(checkRoutineWatch(deps, routine)).resolves.toMatchObject({
      changed: true,
      state: { detail: "New: m9" },
    });
  });
});
