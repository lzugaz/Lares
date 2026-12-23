import type { AdapterContext, ManagedConnectorProvider } from "@lares/adapter-kit";
import { spaceToolKey } from "@lares/contracts";
import {
  appCapabilityApps,
  appConnectCard,
  capabilityPresets,
  matchAppCapability,
  matchAppCatalog,
  matchesAppConnection,
} from "@lares/core";
import type { PrismaClient, ThreadEvents } from "@lares/db";
import {
  appendEventInTransaction,
  assertToolAllowed,
  createThreadMessageInTransaction,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  ToolNotAllowedError,
} from "@lares/db";
import { bestEffort } from "@lares/logging";
import {
  CONNECT_APP_CAPABILITY_NEXT_STEP,
  CONNECT_APP_READY_MESSAGE,
} from "./connect-app.prompt.js";
import { loadOrganizationReconnectCheck } from "./connection-context.js";
import { DEFAULT_CONNECTOR_ID } from "./connector-registry.js";
import { addedPresetServers } from "./preset-connections.js";

const RECENT_MESSAGES = 50;

/** Catalog data is the only source of card content; serialize dedupe with the message write. */
export async function connectApp(
  deps: { prisma: PrismaClient; events: ThreadEvents },
  providers: ManagedConnectorProvider[],
  context: AdapterContext,
  target: { id: string; spaceId: string; threadId: string; botId: string },
  app: unknown,
  effectId: string,
) {
  if (typeof app !== "string" || !app.trim() || app.length > 100) {
    return { error: "Provide an app name or slug of at most 100 characters." };
  }
  const load = async (term: string) =>
    (
      await Promise.all(
        providers.map(async (provider) => {
          try {
            const query = await provider.catalog(context, term.trim());
            // A provider's text search may not recognize a featured alias such as gcal.
            const entries = matchAppCatalog(query, term) ? query : await provider.catalog(context);
            return entries
              .filter((entry) => entry.connectorId === provider.describe().id)
              .map((entry) => {
                const shared = context.connectedConnections?.some(
                  (connection) =>
                    connection.organizationId &&
                    connection.connectorId === entry.connectorId &&
                    connection.externalId.toLowerCase() === entry.slug.toLowerCase(),
                );
                return shared ? { ...entry, connected: true } : entry;
              });
          } catch {
            return [];
          }
        }),
      )
    ).flat();
  let catalog = await load(app);
  let capable: ReturnType<typeof matchAppCapability> = [];
  if (!matchAppCatalog(catalog, app) && appCapabilityApps(app).length) {
    catalog = (await Promise.all(appCapabilityApps(app).map(load))).flat();
    capable = matchAppCapability(catalog, app);
    // A catalog app stands in for the preset of the same name.
    const presets = capabilityPresets(app).filter(
      (preset) => !matchAppCatalog(capable, preset.name),
    );
    const added = presets.length
      ? await addedPresetServers(
          deps.prisma,
          context,
          target.botId,
          presets.flatMap((preset) => preset.url ?? []),
        )
      : new Map<string, string>();
    // Already connected through one of them: nothing to ask.
    const connected = capable.find((item) => item.connected);
    if (connected) capable = [connected];
    else if (presets.some((preset) => added.get(preset.url ?? "") === "ready"))
      return { status: "connected" as const, message: CONNECT_APP_READY_MESSAGE };
    else if (presets.length) {
      const names = [
        ...capable.filter((item) => !item.accountKind).map((item) => item.name),
        ...presets.map((preset) => preset.name),
        ...capable.filter((item) => item.accountKind).map((item) => item.name),
      ];
      if (names.length > 1)
        return {
          status: "choices" as const,
          apps: names,
          next_step: CONNECT_APP_CAPABILITY_NEXT_STEP,
        };
      return { status: "not_in_catalog" as const, app: names[0] };
    }
  }
  if (capable.length > 1)
    return {
      status: "choices" as const,
      apps: capable.map((item) => item.name),
      next_step: CONNECT_APP_CAPABILITY_NEXT_STEP,
    };
  // An app connected through any provider counts, even if another provider lists it first.
  const entry =
    capable[0] ??
    matchAppCatalog(
      catalog.filter((item) => item.connected),
      app,
    ) ??
    matchAppCatalog(catalog, app);
  if (!entry) return { status: "not_in_catalog" as const };
  try {
    await assertToolAllowed(deps.prisma, context, [spaceToolKey("app", entry.slug)]);
  } catch (error) {
    if (error instanceof ToolNotAllowedError) return { error: error.message };
    throw error;
  }
  const provider = providers.find((provider) => provider.describe().id === entry.connectorId);
  const matching = context.connectedConnections?.filter(
    (row) =>
      row.connectorId === entry.connectorId &&
      row.externalId.toLowerCase() === entry.slug.toLowerCase(),
  );
  const sharedAccounts = matching?.filter((row) => row.organizationId) ?? [];
  const shared = sharedAccounts[0];
  const orgOnly = shared && !matching?.some((row) => !row.organizationId);
  const checkShared =
    orgOnly && provider
      ? await bestEffort(
          "check organization app sign-in",
          loadOrganizationReconnectCheck(provider, {
            ...context,
            organizationId: shared.organizationId,
          }),
        )
      : undefined;
  const reconnect = orgOnly
    ? checkShared &&
      sharedAccounts.every((row) =>
        checkShared({ provider: entry.slug, providerRef: row.providerRef ?? null }),
      )
    : entry.connected && ((await provider?.needsReconnect?.(context, entry.slug)) ?? false);
  if (entry.connected && !reconnect)
    return {
      status: "connected",
      message: CONNECT_APP_READY_MESSAGE,
    };
  const block = {
    ...appConnectCard({ ...entry, connected: false }),
    ...(orgOnly ? { organizationConnectionId: shared.id } : {}),
  };
  const committed = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT id FROM threads WHERE id = ${target.threadId} FOR UPDATE`;
    const nonce = `connect-app:${effectId}`;
    const replayed = await tx.message.findFirst({
      where: { threadId: target.threadId, clientNonce: nonce },
      select: { id: true },
    });
    if (replayed) return null;
    // A later request needs a card tied to its own run, even when the app is the same.
    const recent = await tx.message.findMany({
      where: { threadId: target.threadId, runId: target.id },
      select: { id: true, blocks: true },
      orderBy: { createdAt: "desc" },
      take: RECENT_MESSAGES,
    });
    if (
      recent.some((message) =>
        storedMessageBlocks(message).some(
          (candidate) =>
            matchesAppConnection(candidate, entry.connectorId, entry.slug, DEFAULT_CONNECTOR_ID) &&
            candidate.status === "pending" &&
            candidate.organizationConnectionId === block.organizationConnectionId,
        ),
      )
    )
      return null;
    const message = await createThreadMessageInTransaction(tx, {
      threadId: target.threadId,
      botId: target.botId,
      runId: target.id,
      role: "bot",
      blocks: [block],
      clientNonce: nonce,
    });
    const event = await appendEventInTransaction(tx, {
      spaceId: target.spaceId,
      threadId: target.threadId,
      botId: target.botId,
      runId: target.id,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "bot", blocks: [block] },
    });
    return event;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if (committed)
    await deps.events.notify(
      target.threadId,
      committed.seq,
      committed.firstResponse ? target.id : undefined,
    );
  const shown = committed ? "Connection card shown." : "Connection card already shown.";
  return {
    status: "pending",
    message: reconnect
      ? `${shown} The saved connection gives this app no tools, so the user must reconnect it. Wait for them to do so.`
      : `${shown} Wait for the user to connect the app.`,
  };
}
