import type { AccountKind, ConnectAccountInput } from "@lares/contracts";
import { ConnectionSetupError, OTHER_ACCOUNT_PRESET } from "@lares/contracts";
import { bestEffort } from "@lares/logging";
import type { AccountConnectorDeps } from "../../../integrations/accounts/account-connector.js";
import {
  AccountConnector,
  AccountError,
} from "../../../integrations/accounts/account-connector.js";
import { checkAccountHost } from "../../../integrations/accounts/account-host.js";
import type { MailServer } from "../../../integrations/accounts/account-presets.js";
import { EMAIL_PRESETS } from "../../../integrations/accounts/account-presets.js";
import type { ResolveHostname } from "../../../network/network-address.js";
import { EMAIL_ACCOUNT_TOOLS } from "./email-account.tool-definition.js";
import {
  listFolders,
  markMail,
  moveMail,
  readMail,
  searchMail,
  specialFolder,
  text,
} from "./mail-operations.js";
import type { MailServerAccess, MailTransports } from "./mail-session.js";
import { mailTransports, smtpOptions, withImap } from "./mail-session.js";

type EmailAccount = {
  email: string;
  password: string;
  imap: MailServer;
  smtp: MailServer;
};

/** Gmail files what it sends by itself; a second copy would show every message twice. */
const FILES_SENT_MAIL = new Set(["smtp.gmail.com"]);

export class EmailAccountConnector extends AccountConnector<EmailAccount> {
  readonly kind: AccountKind = "email";
  protected readonly appName = "Other email account";
  protected readonly appDescription = "Search, read, draft, and send email.";
  protected readonly tools = EMAIL_ACCOUNT_TOOLS;

  constructor(
    deps: AccountConnectorDeps,
    private readonly transports: MailTransports = mailTransports,
    private readonly resolve?: ResolveHostname,
  ) {
    super(deps);
  }

  async prepare(input: ConnectAccountInput, signal: AbortSignal): Promise<EmailAccount> {
    const preset = EMAIL_PRESETS.find(({ id }) => id === input.preset);
    if (!preset) throw new ConnectionSetupError("Choose your email provider.");
    if (preset.unsupported)
      throw new ConnectionSetupError(
        "Outlook no longer accepts app passwords, so it can't be connected this way.",
      );
    const custom = preset.id === OTHER_ACCOUNT_PRESET;
    const imap = custom
      ? customServer(input.imapHost, input.imapPort ?? 993, "IMAP")
      : preset.imap!;
    const smtp = custom
      ? customServer(input.smtpHost, input.smtpPort ?? 465, "SMTP")
      : preset.smtp!;
    // Providers show app passwords in groups; the spaces are not part of them.
    const password = custom ? input.password : input.password.replace(/\s+/g, "");
    const account = { email: input.email, password, imap, smtp };
    await this.check(imap.host, password, signal, async (limit) => {
      await withImap(this.transports, await this.server(account, imap), limit, async () => true);
    });
    await this.check(smtp.host, password, signal, async () => {
      const client = await this.transports.smtp(smtpOptions(await this.server(account, smtp)));
      try {
        await client.verify();
      } finally {
        client.close();
      }
    });
    return account;
  }

  /** Checked again on every use: a saved name may since point somewhere it must not. */
  private async server(account: EmailAccount, server: MailServer): Promise<MailServerAccess> {
    const host = await checkAccountHost(server.host, {
      allowPrivate: this.deps.allowPrivateEndpoint,
      resolve: this.resolve,
    });
    return { ...host, port: server.port, user: account.email, password: account.password };
  }

  protected async invoke(
    account: EmailAccount,
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (tool === "email_account_send_email") return this.send(account, args, signal);
    const imap = await this.server(account, account.imap);
    return withImap(this.transports, imap, signal, async (client) => {
      switch (tool) {
        case "email_account_search_email":
          return searchMail(client, args);
        case "email_account_list_folders":
          return listFolders(client);
        case "email_account_read_email":
          return readMail(client, args);
        case "email_account_move_email":
          return moveMail(client, args);
        case "email_account_mark_email":
          return markMail(client, args);
        case "email_account_create_draft": {
          const folder = await specialFolder(client, "drafts");
          if (!folder) throw new AccountError("This mailbox has no Drafts folder.");
          await client.append(folder, await composeMime(account, args), ["\\Draft", "\\Seen"]);
          return { saved: true, folder };
        }
        default:
          throw new AccountError(`Unknown email tool ${tool}`);
      }
    });
  }

  private async send(account: EmailAccount, args: Record<string, unknown>, signal: AbortSignal) {
    const message = outgoingMessage(account, args);
    const raw = await composeMime(account, args);
    const server = await this.server(account, account.smtp);
    const client = await this.transports.smtp(smtpOptions(server));
    const drop = () => client.close();
    signal.addEventListener("abort", drop, { once: true });
    try {
      signal.throwIfAborted();
      await client.sendMail({
        envelope: { from: account.email, to: [message.to, message.cc].filter(Boolean).join(", ") },
        raw,
      });
    } finally {
      signal.removeEventListener("abort", drop);
      client.close();
    }
    // The message is gone already, so a failed copy must not read as a failed send.
    if (!FILES_SENT_MAIL.has(account.smtp.host))
      await bestEffort(
        "save a copy of sent mail",
        this.server(account, account.imap).then((imap) =>
          withImap(this.transports, imap, signal, async (client) => {
            const folder = await specialFolder(client, "sent");
            if (folder) await client.append(folder, raw, ["\\Seen"]);
          }),
        ),
      );
    return { sent: true, to: message.to, ...(message.cc ? { cc: message.cc } : {}) };
  }
}

function customServer(host: string | undefined, port: number, protocol: string): MailServer {
  if (!host?.trim()) throw new ConnectionSetupError(`Enter the ${protocol} server.`);
  return { host: host.trim().toLowerCase(), port };
}

function outgoingMessage(account: EmailAccount, args: Record<string, unknown>) {
  const to = text(args, "to");
  if (!to) throw new AccountError("Add a recipient.");
  const replyTo = text(args, "in_reply_to");
  return {
    from: account.email,
    to,
    cc: text(args, "cc"),
    subject: typeof args.subject === "string" ? args.subject : "",
    text: typeof args.body === "string" ? args.body : "",
    ...(replyTo ? { inReplyTo: replyTo, references: replyTo } : {}),
  };
}

async function composeMime(account: EmailAccount, args: Record<string, unknown>): Promise<Buffer> {
  const { default: nodemailer } = await import("nodemailer");
  const composer = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const { message } = await composer.sendMail(outgoingMessage(account, args));
  return message as Buffer;
}
