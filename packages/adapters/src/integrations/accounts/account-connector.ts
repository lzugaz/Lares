import type {
  AdapterContext,
  ConnectorCall,
  ConnectorCatalogItem,
  ConnectorEvent,
  ConnectorTool,
  ManagedConnectorProvider,
  SecretStore,
} from "@lares/adapter-kit";
import type { AccountKind, ConnectAccountInput } from "@lares/contracts";
import { ACCOUNT_CONNECTOR_IDS, ConnectionSetupError } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { resolveAccountToolCall, scopeConnectorTools } from "../connector-accounts.js";
import { filterCatalog } from "../connector-catalog.js";
import {
  combineSignals,
  redactConnectorPayload,
  sanitizeConnectorError,
} from "../connector-safety.js";
import { isUnreachableHost } from "../connector-source.js";

/** One account call, connect checks included, never waits longer than this. */
const ACCOUNT_TIMEOUT_MS = 60_000;

export interface AccountConnectorDeps {
  prisma: PrismaClient;
  secrets: SecretStore;
  /** The operator lets people reach servers on this computer or a private network. */
  allowPrivateEndpoint: boolean;
}

/** The part of every saved account that the error paths need. */
type SavedAccount = { email: string; password: string };

/** Only what a person can act on: the server's answer, without their password in it. */
export class AccountError extends Error {}

/**
 * Accounts a person connects with an address and an app password. One row per account; the
 * password and server addresses live only in its sealed secret.
 */
export abstract class AccountConnector<Account extends SavedAccount>
  implements ManagedConnectorProvider
{
  abstract readonly kind: AccountKind;
  protected abstract readonly appName: string;
  protected abstract readonly appDescription: string;
  protected abstract readonly tools: readonly ConnectorTool[];

  constructor(protected readonly deps: AccountConnectorDeps) {}

  get id(): string {
    return ACCOUNT_CONNECTOR_IDS[this.kind];
  }

  /** Checks the details against the server and returns what to save. */
  abstract prepare(input: ConnectAccountInput, signal: AbortSignal): Promise<Account>;

  protected abstract invoke(
    account: Account,
    tool: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown>;

  describe() {
    return {
      id: this.id,
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { discover: true, oauth: false, secretsBrokered: true },
    };
  }

  /** Wraps a connect check so its failures read as something the person can fix. */
  protected async check<T>(
    host: string,
    password: string,
    signal: AbortSignal,
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const limit = combineSignals(signal, AbortSignal.timeout(ACCOUNT_TIMEOUT_MS));
    try {
      return await run(limit);
    } catch (error) {
      if (signal.aborted || error instanceof ConnectionSetupError) throw error;
      if (isRejectedSignIn(error))
        throw new ConnectionSetupError(
          "The server rejected the address or password. Use an app password, not your usual one.",
        );
      if (isUnreachableHost(error))
        throw new ConnectionSetupError(`Couldn't reach ${host} over a secure connection.`);
      throw new ConnectionSetupError(sanitizeConnectorError(error, [password]));
    }
  }

  async catalog(context: AdapterContext, query?: string): Promise<ConnectorCatalogItem[]> {
    const connected = (await this.listConnectedExternalIds(context)).length > 0;
    return filterCatalog(
      [
        {
          connectorId: this.id,
          slug: this.id,
          name: this.appName,
          description: this.appDescription,
          logo: null,
          connected,
          noAuth: false,
          accountKind: this.kind,
        },
      ],
      query ?? "",
    );
  }

  async listConnectedExternalIds(context: AdapterContext): Promise<string[]> {
    const row = await this.deps.prisma.connection.findFirst({
      where: {
        spaceId: context.spaceId,
        userId: context.userId,
        connectorId: this.id,
        status: "connected",
      },
      select: { id: true },
    });
    return row ? [this.id] : [];
  }

  async connectionReady(context: AdapterContext): Promise<boolean> {
    return (await this.listConnectedExternalIds(context)).length > 0;
  }

  async begin(): Promise<never> {
    throw new ConnectionSetupError("Add this account with its address and app password.");
  }

  async complete(request: { state: string }): Promise<{ connectionRef: string }> {
    return { connectionRef: request.state };
  }

  /** `ref` is the account's secret id, so removing the account removes the password. */
  async revoke(ref: string, context: AdapterContext): Promise<void> {
    const where = { id: ref, userId: context.userId, spaceId: context.spaceId, kind: this.id };
    const secret = await this.deps.prisma.secret.findFirst({ where });
    if (!secret) return;
    if (this.deps.secrets.isRemote(secret.ciphertext))
      await this.deps.secrets.delete(secret.ciphertext, secret.id);
    await this.deps.prisma.secret.deleteMany({ where });
  }

  async listAppTools(): Promise<ConnectorTool[]> {
    return [...this.tools];
  }

  async discoverTools(context: AdapterContext): Promise<ConnectorTool[]> {
    return (context.connectedConnections ?? [])
      .filter((connection) => connection.connectorId === this.id)
      .flatMap((connection) =>
        scopeConnectorTools(
          this.tools.map((tool) => ({
            ...tool,
            route: { connectorId: this.id, resourceId: this.id, toolName: tool.name },
          })),
          connection,
        ),
      );
  }

  async resolveCall(call: ConnectorCall, context: AdapterContext) {
    if (call.route) return undefined;
    return resolveAccountToolCall(call, await this.discoverTools(context));
  }

  async *execute(call: ConnectorCall, context: AdapterContext): AsyncIterable<ConnectorEvent> {
    const selected = call.route?.connectionId ?? call.connectionId;
    const connections = (context.connectedConnections ?? []).filter(
      (connection) => connection.connectorId === this.id,
    );
    const connection = selected
      ? connections.find(({ id }) => id === selected)
      : connections.length === 1
        ? connections[0]
        : undefined;
    const account = connection ? await this.load(connection.id, context) : undefined;
    if (!account) {
      yield { type: "error", message: "That account is unavailable. Connect it again." };
      return;
    }
    const signal = combineSignals(context.signal, AbortSignal.timeout(ACCOUNT_TIMEOUT_MS));
    try {
      signal.throwIfAborted();
      const data = await this.invoke(account, call.route?.toolName ?? call.tool, call.args, signal);
      yield { type: "result", data: redactConnectorPayload(data, [account.password]) };
    } catch (error) {
      yield {
        type: "error",
        message: isRejectedSignIn(error)
          ? "The server rejected the saved password. Connect the account again."
          : sanitizeConnectorError(error, [account.password]),
      };
    }
  }

  private async load(connectionId: string, context: AdapterContext): Promise<Account | undefined> {
    const row = await this.deps.prisma.connection.findFirst({
      where: {
        id: connectionId,
        spaceId: context.spaceId,
        userId: context.userId,
        connectorId: this.id,
        status: "connected",
      },
      select: { secretId: true },
    });
    if (!row?.secretId) return undefined;
    const secret = await this.deps.prisma.secret.findFirst({
      where: { id: row.secretId, userId: context.userId, kind: this.id },
    });
    if (!secret) return undefined;
    return JSON.parse(await this.deps.secrets.load(secret.ciphertext, secret.id)) as Account;
  }
}

/** IMAP marks a refused login, SMTP reports `EAUTH`, and HTTP answers 401. */
function isRejectedSignIn(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { authenticationFailed, code } = error as { authenticationFailed?: boolean; code?: string };
  return (
    authenticationFailed === true ||
    code === "EAUTH" ||
    /invalid credentials|\b401\b/i.test(error.message)
  );
}
