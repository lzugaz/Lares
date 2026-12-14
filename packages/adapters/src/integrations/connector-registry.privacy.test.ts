import type { AdapterContext, ConnectorProvider, ConnectorTool } from "@lares/adapter-kit";
import { describe, expect, it } from "vitest";
import { ConnectorRegistry, PRIVACY_CONNECTOR_REFUSAL } from "./connector-registry.js";

const tool = (name: string): ConnectorTool => ({
  name,
  description: name,
  inputSchema: { type: "object", properties: {} },
});

function provider(id: string): ConnectorProvider {
  return {
    describe: () => ({
      id,
      contractVersion: "1",
      adapterVersion: "0",
      capabilities: { discover: true, oauth: false, secretsBrokered: false },
    }),
    discoverTools: async () => [tool(`${id}_tool`)],
    async *execute() {
      yield { type: "result", result: { ok: true } };
    },
  } as ConnectorProvider;
}

const context = { userId: "u", spaceId: "s" } as AdapterContext;

describe("the connector registry in privacy mode", () => {
  const registry = (privacy: boolean) =>
    new ConnectorRegistry([provider("composio"), provider("mcp")], async () => privacy);

  it("offers only the MCP connector, which checks each server's address itself", async () => {
    expect((await registry(true).discoverTools(context)).map(({ name }) => name)).toEqual([
      "mcp_tool",
    ]);
    expect((await registry(false).discoverTools(context)).map(({ name }) => name)).toEqual([
      "composio_tool",
      "mcp_tool",
    ]);
  });

  it("refuses a call to any other connector", async () => {
    const events = [];
    for await (const event of registry(true).execute(
      {
        tool: "composio_tool",
        args: {},
        executionId: "e1",
        route: { connectorId: "composio", toolName: "composio_tool" },
      },
      context,
    ))
      events.push(event);

    expect(events).toEqual([{ type: "error", message: PRIVACY_CONNECTOR_REFUSAL }]);
  });
});
