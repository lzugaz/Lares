import { MCP_SOURCE_PRESETS } from "@lares/core";
import { searchMcpRegistry } from "../mcp/mcp-registry.js";
import { addMcpServerFromTool } from "../mcp/mcp-server-tool.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import {
  CONNECT_APP_CHOICES_NEXT_STEP,
  CONNECT_APP_NOT_FOUND_MESSAGE,
  CONNECT_APP_REGISTRY_DOWN_MESSAGE,
  CONNECT_APP_TOKEN_NEXT_STEP,
} from "./connect-app.prompt.js";

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * An app outside the connector catalog: a known MCP preset gets the usual approval card, anything
 * else is searched in the MCP registry and offered as choices. Nothing is added unasked.
 */
export async function connectAppViaMcp(
  deps: ExecutorDeps,
  run: Parameters<typeof addMcpServerFromTool>[1],
  botId: string,
  app: string,
  executionId: string,
  signal?: AbortSignal,
) {
  const query = plain(app);
  const preset = MCP_SOURCE_PRESETS.find(
    (item) => plain(item.id) === query || plain(item.name) === query,
  );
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
  const found = await searchMcpRegistry(app, deps.secretHttp, signal);
  if (!found?.length) {
    return {
      status: "unavailable",
      message: found ? CONNECT_APP_NOT_FOUND_MESSAGE : CONNECT_APP_REGISTRY_DOWN_MESSAGE,
    };
  }
  return { status: "choices", servers: found, next_step: CONNECT_APP_CHOICES_NEXT_STEP };
}
