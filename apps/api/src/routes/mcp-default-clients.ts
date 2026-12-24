import {
  getMcpDefaultClients,
  removeMcpDefaultClient,
  saveMcpDefaultClient,
  setUpMcpProvider,
} from "../integrations/mcp-default-clients.js";
import type { RouterContext } from "./context.js";

/** OAuth clients saved once for every user's MCP servers. */
export function mcpDefaultClientRoutes({ deps, mcpOAuthDefaults, authed }: RouterContext) {
  const clients = { ...deps, defaults: mcpOAuthDefaults };
  return {
    setUpProvider: authed.mcp.setUpProvider.handler(async ({ context, input }) => {
      await setUpMcpProvider(clients, context.actor, input);
      return { ok: true as const };
    }),
    defaultClients: {
      get: authed.mcp.defaultClients.get.handler(({ context }) =>
        getMcpDefaultClients(clients, context.actor),
      ),
      save: authed.mcp.defaultClients.save.handler(({ context, input }) =>
        saveMcpDefaultClient(clients, context.actor, input),
      ),
      remove: authed.mcp.defaultClients.remove.handler(({ context, input }) =>
        removeMcpDefaultClient(clients, context.actor, input.issuer),
      ),
    },
  };
}
