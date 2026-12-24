import type { ImapFlow, ImapFlowOptions } from "imapflow";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import type { AccountHost } from "../../../integrations/accounts/account-host.js";

export interface MailServerAccess extends AccountHost {
  port: number;
  user: string;
  password: string;
}

export type ImapClient = Pick<
  ImapFlow,
  | "connect"
  | "logout"
  | "close"
  | "list"
  | "getMailboxLock"
  | "search"
  | "fetchAll"
  | "fetchOne"
  | "append"
  | "messageMove"
  | "messageFlagsAdd"
  | "messageFlagsRemove"
>;

interface SmtpClient {
  verify(): Promise<unknown>;
  sendMail(message: object): Promise<unknown>;
  close(): void;
}

export interface MailTransports {
  imap(options: ImapFlowOptions): Promise<ImapClient>;
  smtp(options: SMTPTransport.Options): Promise<SmtpClient>;
}

const CONNECT_TIMEOUT_MS = 15_000;
const IDLE_TIMEOUT_MS = 45_000;
/** Implicit TLS ports; every other port must upgrade with STARTTLS before signing in. */
const IMAPS_PORT = 993;
const SMTPS_PORT = 465;

/** Loaded only once someone has connected an account. */
export const mailTransports: MailTransports = {
  async imap(options) {
    const { ImapFlow } = await import("imapflow");
    const client = new ImapFlow(options);
    // Failures also reject the pending call; without a listener they would end the process.
    client.on("error", () => undefined);
    return client;
  },
  async smtp(options) {
    const { default: nodemailer } = await import("nodemailer");
    return nodemailer.createTransport(options);
  },
};

function imapOptions(server: MailServerAccess): ImapFlowOptions {
  const secure = server.port === IMAPS_PORT;
  return {
    host: server.address,
    servername: server.servername,
    port: server.port,
    secure,
    ...(secure ? {} : { doSTARTTLS: true }),
    auth: { user: server.user, pass: server.password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: IDLE_TIMEOUT_MS,
  };
}

export function smtpOptions(server: MailServerAccess): SMTPTransport.Options {
  const secure = server.port === SMTPS_PORT;
  return {
    host: server.address,
    port: server.port,
    secure,
    ...(secure ? {} : { requireTLS: true }),
    tls: { servername: server.servername },
    auth: { user: server.user, pass: server.password },
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: CONNECT_TIMEOUT_MS,
    socketTimeout: IDLE_TIMEOUT_MS,
  };
}

/** Signs in, runs one operation and signs out; an aborted call drops the socket. */
export async function withImap<T>(
  transports: MailTransports,
  server: MailServerAccess,
  signal: AbortSignal,
  run: (client: ImapClient) => Promise<T>,
): Promise<T> {
  const client = await transports.imap(imapOptions(server));
  const drop = () => client.close();
  signal.addEventListener("abort", drop, { once: true });
  try {
    signal.throwIfAborted();
    await client.connect();
    return await run(client);
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    signal.removeEventListener("abort", drop);
    await client.logout().catch(() => client.close());
  }
}
