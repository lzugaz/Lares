import { findSourcePreset } from "@lares/core";
import { addMcpServerFromTool } from "../mcp/mcp-server-tool.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import {
  CONNECT_APP_NOT_FOUND_MESSAGE,
  CONNECT_APP_READY_MESSAGE,
  CONNECT_APP_TOKEN_NEXT_STEP,
  CONNECT_APP_UNFINISHED_NEXT_STEP,
} from "./connect-app.prompt.js";
import { addedPresetServers } from "./preset-connections.js";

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
  const preset = findSourcePreset(app);
  if (preset?.url) {
    const added = await addedPresetServers(deps.prisma, run, botId, [preset.url]);
    if (added.get(preset.url) === "ready")
      return { status: "connected", message: CONNECT_APP_READY_MESSAGE };
    if (added.has(preset.url))
      return {
        status: "needs_sign_in",
        app: preset.name,
        next_step: CONNECT_APP_UNFINISHED_NEXT_STEP,
      };
  }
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
