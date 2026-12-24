import type { Connection, ConnectionCatalogItem } from "@lares/contracts";
import { matchFeaturedConnectorId } from "./featured-connectors.js";
import { ACCOUNT_LOGOS, mcpAppLogo } from "./mcp-app-logos.js";

/** Suggested where the catalog has no artwork of its own; everyone can connect these. */
const BUILT_IN_SUGGESTIONS = [
  { name: "Gmail", logo: mcpAppLogo("https://gmailmcp.googleapis.com") },
  { name: "Google Calendar", logo: mcpAppLogo("https://calendarmcp.googleapis.com") },
  { name: "Google Drive", logo: mcpAppLogo("https://drivemcp.googleapis.com") },
];

function isFamiliarApp(item: ConnectionCatalogItem) {
  return (
    matchFeaturedConnectorId(item.slug) !== null ||
    matchFeaturedConnectorId(item.name) !== null ||
    item.slug.toLowerCase() === "github"
  );
}

/**
 * Connected apps, or familiar suggestions, which always have artwork. Without `suggest`
 * it lists connected apps only, for a surface with no words to say the rest are suggestions.
 */
export function connectedAppMarks(
  catalog: readonly ConnectionCatalogItem[],
  connections: readonly Connection[],
  { suggest = true }: { suggest?: boolean } = {},
) {
  const connected = catalog.filter(
    (item) =>
      item.connected ||
      connections.some(
        (row) =>
          row.status === "connected" &&
          row.connectorId === item.connectorId &&
          row.provider.toLowerCase() === item.slug.toLowerCase(),
      ),
  );
  if (!connected.length && !suggest) return [];
  const apps = (connected.length ? connected : catalog.filter((item) => item.logo))
    .map((item) => ({
      ...item,
      logo: item.logo ?? (item.accountKind ? ACCOUNT_LOGOS[item.accountKind] : null),
    }))
    .sort(
      (a, b) =>
        Number(Boolean(b.logo)) - Number(Boolean(a.logo)) ||
        (connected.length ? 0 : Number(isFamiliarApp(b)) - Number(isFamiliarApp(a))),
    )
    .filter((item, index, apps) => apps.findIndex((app) => app.name === item.name) === index);
  if (!apps.length && catalog.length) return BUILT_IN_SUGGESTIONS;
  const initials = new Set<string>();
  const preferred = apps.filter((app) => {
    if (app.logo) return true;
    const initial = Array.from(app.name)[0]?.toUpperCase() ?? "";
    if (initials.has(initial)) return false;
    initials.add(initial);
    return true;
  });
  return [...preferred, ...apps.filter((app) => !preferred.includes(app))]
    .slice(0, 3)
    .map(({ name, logo }) => ({ name, logo }));
}
