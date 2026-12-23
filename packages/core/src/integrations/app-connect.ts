import type { Connection, ConnectionCatalogItem, MessageBlock } from "@lares/contracts";
import { sliceWellFormed } from "../primitives/utf8.js";
import { connectionLabelFrom } from "./connection-catalog.js";
import { featuredConnectorProvidersMatch } from "./featured-connectors.js";
import type { AppCapability } from "./mcp-source-presets.js";
import { MCP_SOURCE_PRESETS } from "./mcp-source-presets.js";

export type AppConnectBlock = Extract<MessageBlock, { kind: "app_connect" }>;

const APP_DESCRIPTIONS: Record<string, string> = {
  slack: "Search, read, and send messages.",
  gmail: "Search, read, draft, and send email.",
  googlecalendar: "Search events and schedule meetings.",
  notion: "Search and edit pages and databases.",
  googledocs: "Draft and edit documents.",
  hackernews: "Search stories and discussions.",
};

const EMAIL_ACCOUNT = "Other email account";
const CALENDAR_ACCOUNT = "Other calendar account";

/** Apps only a catalog has, and the password accounts for providers with no preset. */
const EXTRA_APPS: Partial<Record<AppCapability, readonly string[]>> = {
  email: ["Outlook", EMAIL_ACCOUNT],
  calendar: ["Outlook Calendar", CALENDAR_ACCOUNT],
  files: ["OneDrive"],
};

/** Other words a bot may use for a capability. */
const CAPABILITY_WORDS: Record<string, AppCapability> = {
  mail: "email",
  inbox: "email",
  drive: "files",
  storage: "files",
  docs: "documents",
  spreadsheet: "spreadsheets",
  slides: "presentations",
  messaging: "chat",
  projects: "tasks",
  "project management": "tasks",
  todos: "tasks",
  "to-do": "tasks",
  billing: "payments",
  invoices: "payments",
  repositories: "code",
  repos: "code",
  image: "images",
  videos: "video",
  "meeting notes": "meetings",
  transcripts: "meetings",
  bookings: "scheduling",
  appointments: "scheduling",
  database: "databases",
  website: "websites",
  hosting: "websites",
  "customer support": "support",
  helpdesk: "support",
  banking: "finance",
  expenses: "finance",
};

/** Providers only an app password reaches. */
const ACCOUNT_ONLY_APPS: Record<string, readonly string[]> = {
  "icloud mail": [EMAIL_ACCOUNT],
  "yahoo mail": [EMAIL_ACCOUNT],
  fastmail: [EMAIL_ACCOUNT],
  "icloud calendar": [CALENDAR_ACCOUNT],
  "apple calendar": [CALENDAR_ACCOUNT],
};

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function appCapability(term: string): AppCapability | null {
  const word = term.trim().toLowerCase();
  if (Object.hasOwn(CAPABILITY_WORDS, word)) return CAPABILITY_WORDS[word]!;
  return MCP_SOURCE_PRESETS.some((preset) => preset.capabilities?.includes(word as AppCapability))
    ? (word as AppCapability)
    : null;
}

/** A built-in preset by its id, name or a known alias such as "google mail". */
export function findSourcePreset(term: string) {
  const query = plain(term);
  return MCP_SOURCE_PRESETS.find(
    (preset) =>
      plain(preset.id) === query ||
      plain(preset.name) === query ||
      featuredConnectorProvidersMatch(preset.id, term),
  );
}

/** The presets that meet a capability; empty for an app name. */
export function capabilityPresets(term: string) {
  const capability = appCapability(term);
  if (!capability) return [];
  return MCP_SOURCE_PRESETS.filter(
    (preset) => preset.url && preset.capabilities?.includes(capability),
  );
}

/** Names of the apps that meet a capability, preset or not; empty for an app name. */
export function appCapabilityApps(app: string): readonly string[] {
  const account = ACCOUNT_ONLY_APPS[app.trim().toLowerCase()];
  if (account) return account;
  const capability = appCapability(app);
  if (!capability) return [];
  return [
    ...capabilityPresets(app).map((preset) => preset.name),
    ...(EXTRA_APPS[capability] ?? []),
  ];
}

/** The catalog's apps that provide a capability such as email; empty for an app name. */
export function matchAppCapability(catalog: ConnectionCatalogItem[], app: string) {
  const found = new Map<string, ConnectionCatalogItem>();
  for (const name of appCapabilityApps(app)) {
    const entry = matchAppCatalog(catalog, name);
    if (entry) found.set(`${entry.connectorId}:${entry.slug}`, entry);
  }
  return preferCatalogApps([...found.values()]);
}

/**
 * The password accounts are the way in when no catalog app is: a connected app of either sort
 * wins, and otherwise a catalog app's own sign-in is offered over typing a password.
 */
function preferCatalogApps(apps: ConnectionCatalogItem[]) {
  const connected = apps.filter((entry) => entry.connected);
  if (connected.length) return connected;
  const catalogApps = apps.filter((entry) => !entry.accountKind);
  return catalogApps.length ? catalogApps : apps;
}

export function matchAppCatalog(catalog: ConnectionCatalogItem[], app: string) {
  const query = app.trim().toLowerCase();
  return (
    catalog.find(
      (entry) => entry.slug.toLowerCase() === query || entry.name.toLowerCase() === query,
    ) ?? catalog.find((entry) => featuredConnectorProvidersMatch(entry.slug, query))
  );
}

/** Like `matchAppCatalog`, but an entry some provider reports connected wins. */
export function matchConnectedAppCatalog(catalog: ConnectionCatalogItem[], app: string) {
  return (
    matchAppCatalog(
      catalog.filter((entry) => entry.connected),
      app,
    ) ?? matchAppCatalog(catalog, app)
  );
}

export function appConnectCard(entry: ConnectionCatalogItem): AppConnectBlock {
  const curatedDescription = Object.entries(APP_DESCRIPTIONS).find(
    ([slug]) =>
      entry.slug.toLowerCase() === slug || featuredConnectorProvidersMatch(entry.slug, slug),
  )?.[1];
  const catalogDescription = entry.description?.replace(/\s+/g, " ").trim() ?? "";
  const description =
    curatedDescription ??
    (catalogDescription.length > 200
      ? `${sliceWellFormed(catalogDescription, 199).trimEnd()}…`
      : catalogDescription);
  return {
    kind: "app_connect",
    connectorId: entry.connectorId,
    provider: entry.slug,
    name: entry.name,
    description,
    logo: entry.logo ?? null,
    ...(entry.accountKind ? { accountKind: entry.accountKind } : {}),
    status: entry.connected ? "connected" : "pending",
  };
}

/** `defaultConnectorId` is the connector a card that names none belongs to. */
export function matchesAppConnection(
  block: MessageBlock,
  connectorId: string,
  provider: string,
  defaultConnectorId: string,
): block is AppConnectBlock {
  return (
    block.kind === "app_connect" &&
    (block.connectorId ?? defaultConnectorId) === connectorId &&
    (block.provider.toLowerCase() === provider.toLowerCase() ||
      featuredConnectorProvidersMatch(block.provider, provider))
  );
}

/** The block as connecting the app leaves it: the same block unless it is that app's open card. */
export function connectedAppBlock(
  block: MessageBlock,
  connectorId: string,
  provider: string,
  defaultConnectorId: string,
): MessageBlock {
  return matchesAppConnection(block, connectorId, provider, defaultConnectorId) &&
    block.status !== "connected"
    ? { ...block, status: "connected" }
    : block;
}

/** Shared completion input for inline cards on every client. */
export function appConnectedInput(
  botId: string,
  threadId: string,
  block: AppConnectBlock,
  messageId?: string,
) {
  return {
    botId,
    threadId,
    ...(messageId ? { messageId } : {}),
    ...(block.organizationConnectionId
      ? { organizationConnectionId: block.organizationConnectionId }
      : {}),
    connectorId: block.connectorId,
    provider: block.provider,
  };
}

/** What an app card sends as the new connection's name: its catalog name, kept to a valid label. */
export function appConnectLabel(block: AppConnectBlock) {
  return connectionLabelFrom(block.name, block.provider);
}

export function appConnectState(
  block: AppConnectBlock,
  connections: Connection[] | undefined,
  localStatus: AppConnectBlock["status"],
) {
  const shared = connections?.find((row) => row.id === block.organizationConnectionId);
  return {
    canAuthorize: !block.organizationConnectionId || shared?.manageable === true,
    status:
      block.status === "connected" || shared?.status === "connected" ? "connected" : localStatus,
  } as const;
}

export function appConnectRequest(block: AppConnectBlock) {
  return block.organizationConnectionId
    ? {
        procedure: "connections/reconnectOrganization" as const,
        input: { connectionId: block.organizationConnectionId },
      }
    : {
        procedure: "connections/begin" as const,
        input: {
          connectorId: block.connectorId,
          provider: block.provider,
          displayName: appConnectLabel(block),
        },
      };
}
