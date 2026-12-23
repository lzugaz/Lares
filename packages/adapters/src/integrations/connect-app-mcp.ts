import type { SourcePreset } from "@lares/core";
import {
  appCapabilityApps,
  featuredConnectorProvidersMatch,
  MCP_SOURCE_PRESETS,
} from "@lares/core";
import { addMcpServerFromTool } from "../mcp/mcp-server-tool.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import {
  CONNECT_APP_CAPABILITY_NEXT_STEP,
  CONNECT_APP_NOT_FOUND_MESSAGE,
  CONNECT_APP_TOKEN_NEXT_STEP,
} from "./connect-app.prompt.js";

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const offered = MCP_SOURCE_PRESETS;

/** The built-in preset an app name or alias (such as "google mail") names. */
export function findMcpPreset(app: string): SourcePreset | undefined {
  const query = plain(app);
  if (!query) return undefined;
  return (
    offered.find((item) => plain(item.id) === query || plain(item.name) === query) ??
    offered.find((item) => featuredConnectorProvidersMatch(item.id, app.trim().toLowerCase()))
  );
}

/** Needs whose apps the core list may not name, since they are also provider ids. */
const PRESET_NEEDS: Record<string, readonly string[]> = { payments: ["Stripe"] };

/** The built-in presets that provide a need such as "email"; empty for an app name. */
export function mcpPresetsFor(app: string): SourcePreset[] {
  const need = app.trim().toLowerCase();
  const names = new Set([...(PRESET_NEEDS[need] ?? []), ...appCapabilityApps(app)].map(plain));
  return offered.filter((item) => names.has(plain(item.name)));
}

/**
 * An app outside the connector catalog: a built-in MCP preset gets the usual approval card. Nothing
 * outside Lares's own lists is offered; the user adds other servers themselves.
 */
export async function connectAppViaMcp(
  deps: ExecutorDeps,
  run: Parameters<typeof addMcpServerFromTool>[1],
  botId: string,
  app: string,
  executionId: string,
) {
  const capable = findMcpPreset(app) ? [] : mcpPresetsFor(app);
  if (capable.length > 1)
    return {
      status: "choices",
      apps: capable.map((item) => item.name),
      next_step: CONNECT_APP_CAPABILITY_NEXT_STEP,
    };
  const preset = findMcpPreset(app) ?? capable[0];
  if (preset?.url && (preset.signIn || preset.noAuth)) {
    return addMcpServerFromTool(
      deps,
      run,
      botId,
      { name: preset.name, transport: "streamable_http", endpoint: preset.url },
      executionId,
    );
  }
  if (preset) {
    return {
      status: "needs_token",
      app: preset.name,
      ...(preset.credentialHelpUrl ? { token_page: preset.credentialHelpUrl } : {}),
      next_step: CONNECT_APP_TOKEN_NEXT_STEP,
    };
  }
  return { status: "unavailable", message: CONNECT_APP_NOT_FOUND_MESSAGE };
}
