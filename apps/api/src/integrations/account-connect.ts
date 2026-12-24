import { AccountConnector, advisoryLock } from "@lares/adapters";
import type { Actor, ConnectAccountInput } from "@lares/contracts";
import { ACCOUNT_CONNECTOR_IDS, spaceToolKey } from "@lares/contracts";
import { ClientError, connectionLabelFrom } from "@lares/core";
import { allowConnectedTool, assertToolAllowed, recordSecurityEvent } from "@lares/db";
import { bestEffort } from "@lares/logging";
import { assertOnlineAllowed } from "../account/privacy-mode.js";
import { connectionCreatedEvent } from "../auth/security-audit.js";
import type { RouterDeps } from "../router.js";
import { connectionContext } from "./connection-flows.js";
import { connectionDto, publishConnectionChange } from "./connection-ownership.js";
import { recordToolConnected } from "./tool-connect-analytics.js";

/**
 * Signs in to the person's mail or calendar server, then seals the password beside a connection
 * row. Connecting the same address again replaces what was saved.
 */
export async function connectAccount(
  deps: RouterDeps,
  context: { actor: Actor; signal?: AbortSignal },
  input: ConnectAccountInput,
) {
  const { actor } = context;
  await assertOnlineAllowed(deps.prisma, actor.userId, "connecting an online account");
  const connectorId = ACCOUNT_CONNECTOR_IDS[input.kind];
  const provider = spaceToolKey("app", connectorId);
  await assertToolAllowed(deps.prisma, actor, [provider]);
  const connector = deps.connectors.managed(connectorId);
  if (!(connector instanceof AccountConnector))
    throw new ClientError("BAD_REQUEST", "Accounts can't be connected on this server.");
  const adapterContext = connectionContext(actor, "connections.connectAccount", context.signal);
  const account = await connector.prepare(input, adapterContext.signal);
  const sealed = await deps.secrets.put(JSON.stringify(account), adapterContext);
  const email = input.email.toLowerCase();
  const owned = { spaceId: actor.spaceId, userId: actor.userId, connectorId };

  // A remote secret store keeps the value outside this database, so it is removed there too.
  const forget = async (secret: { id: string; ciphertext: string }) => {
    if (deps.secrets.isRemote(secret.ciphertext))
      await bestEffort(
        "remove a replaced account password",
        deps.secrets.delete(secret.ciphertext, secret.id),
      );
  };
  let replaced: { id: string; ciphertext: string } | null = null;

  const save = deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "account-connection", `${actor.spaceId}:${actor.userId}:${connectorId}`);
    const existing = await tx.connection.findFirst({
      where: { ...owned, status: { not: "revoked" }, metadata: { path: ["email"], equals: email } },
    });
    if (existing?.secretId) {
      const where = { id: existing.secretId, userId: actor.userId };
      replaced = await tx.secret.findFirst({ where, select: { id: true, ciphertext: true } });
      await tx.secret.deleteMany({ where });
    }
    await tx.secret.create({
      data: {
        id: sealed.id,
        userId: actor.userId,
        spaceId: actor.spaceId,
        kind: connectorId,
        ciphertext: sealed.ciphertext,
      },
    });
    const data = {
      status: "connected",
      secretId: sealed.id,
      providerRef: sealed.id,
      metadata: { email },
    };
    const saved = existing
      ? await tx.connection.update({ where: { id: existing.id }, data })
      : await tx.connection.create({
          data: {
            ...owned,
            ...data,
            provider: connectorId,
            displayName: connectionLabelFrom(input.email, connectorId),
          },
        });
    await allowConnectedTool(tx, actor, [provider]);
    return saved;
  });
  const row = await save.catch(async (error: unknown) => {
    await forget(sealed);
    throw error;
  });
  if (replaced) await forget(replaced);

  await recordSecurityEvent(connectionCreatedEvent("connections.connectAccount", row.id, actor));
  recordToolConnected(deps.analytics, actor.userId, row);
  await publishConnectionChange(deps, actor);
  return connectionDto(row);
}
