import { MCP_SOURCE_PRESETS } from "@lares/core";
import { describe, expect, it } from "vitest";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";

import { connectAppViaMcp } from "./connect-app-mcp.js";

const run = { id: "run", spaceId: "space", userId: "user", threadId: "chat", botId: "bot" };

function deps() {
  const requested: string[] = [];
  return {
    requested,
    deps: {
      prisma: { mcpServer: { findMany: async () => [] } },
      secretHttp: {
        resolveHostname: async () => [{ address: "93.184.216.34", family: 4 as const }],
        fetch: async (input: string | URL | Request) => {
          requested.push(String(input));
          return new Response("{}");
        },
      },
    } as unknown as ExecutorDeps,
  };
}
const call = (d: ExecutorDeps, app: string) => connectAppViaMcp(d, run, "bot", app, "effect");

describe("connect_app outside the catalog", () => {
  it("sends a known preset down the add-server path", async () => {
    const f = deps();
    // No secret store: add_mcp_server stops after validating the preset's endpoint.
    expect(await call(f.deps, "Linear")).toEqual({
      error: "Secret storage is not available in this deployment.",
    });
  });

  it("points a token-only preset at its token page instead of asking in chat", async () => {
    expect(await call(deps().deps, "GitHub")).toMatchObject({
      status: "needs_token",
      token_page: "https://github.com/settings/personal-access-tokens/new",
    });
  });

  it.each(MCP_SOURCE_PRESETS.filter((preset) => preset.url))(
    "finds $id by its id and its name",
    async ({ id, name }) => {
      for (const term of [id, name])
        expect(await call(deps().deps, term)).not.toMatchObject({ status: "unavailable" });
    },
  );

  it("finds a preset by a known alias", async () => {
    for (const term of ["gmail", "google mail", "googlemail", "gcal"])
      expect(await call(deps().deps, term)).toEqual({
        error: "Secret storage is not available in this deployment.",
      });
  });

  it("offers nothing outside Lares's own lists and never searches the web", async () => {
    const f = deps();
    expect(await call(f.deps, "Zork")).toMatchObject({
      status: "unavailable",
      message: expect.stringContaining("add_mcp_server"),
    });
    expect(f.requested).toEqual([]);
  });
});
