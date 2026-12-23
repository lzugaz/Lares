import type { AdapterContext, WebProvider } from "@lares/adapter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { webWithAccountSearch } from "./account-web-search.js";

const context: AdapterContext = {
  operationId: "operation",
  traceId: "trace",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};

afterEach(() => vi.unstubAllEnvs());

/** Connections newest first, each with a stored key; any value the run reads is fake. */
function account(providers: string[]) {
  const connections = providers.map((provider) => ({
    id: provider,
    provider,
    secretId: `secret-${provider}`,
  }));
  return {
    prisma: {
      userModelCredential: { findMany: async () => connections },
      secret: {
        findFirst: async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          ciphertext: where.id,
        }),
      },
    },
    secretStore: {
      load: async (ciphertext: string) =>
        JSON.stringify({ kind: "api_key", key: `own-${ciphertext}` }),
    },
  } as unknown as Parameters<typeof webWithAccountSearch>[0];
}

const hit = (from: string) => ({ url: `https://${from}.example/`, title: from, snippet: "" });

const server: WebProvider = {
  describe: () => ({
    id: "server",
    contractVersion: "1",
    adapterVersion: "1",
    capabilities: { search: true, fetch: true, keyless: true, native: false, readability: true },
  }),
  search: async () => [hit("server")],
  fetch: async (request) => ({ url: request.url, title: "read", text: "", truncated: false }),
};

/** Each search host answers with its own results, an empty list, or a status. */
function network(answers: { brave?: number | "empty"; exa?: number | "empty" }) {
  const keys: string[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const name = String(input).includes("brave") ? "brave" : "exa";
    const headers = new Headers(init?.headers);
    keys.push(headers.get("x-subscription-token") ?? headers.get("x-api-key") ?? "");
    const answer = answers[name];
    if (typeof answer === "number") return new Response("", { status: answer });
    const hits = answer === "empty" ? [] : [hit(name)];
    return Response.json(
      name === "brave"
        ? { grounding: { generic: hits.map((entry) => ({ ...entry, snippets: [] })) } }
        : { results: hits },
    );
  });
  return { keys, fetch };
}

async function titles(provider: WebProvider) {
  const hits = await provider.search({ query: "question" }, context);
  return hits.map((entry) => entry.title);
}

describe("account web search", () => {
  it("searches with the newest connection's own key, never the server's", async () => {
    vi.stubEnv("WEB_SEARCH_API_KEY", "server-key");
    const peer = network({});
    const web = webWithAccountSearch(account(["brave", "exa"]), "user", server, peer);
    expect(await titles(web)).toEqual(["brave"]);
    expect(peer.keys).toEqual(["own-secret-brave"]);
  });

  it.each([429, 503, "empty"] as const)("moves on when a provider answers %s", async (answer) => {
    const peer = network({ brave: answer });
    const web = webWithAccountSearch(account(["brave", "exa"]), "user", server, peer);
    expect(await titles(web)).toEqual(["exa"]);
  });

  it("ends at the server's search, and asks an empty provider again next time", async () => {
    const peer = network({ brave: "empty", exa: 429 });
    const web = webWithAccountSearch(account(["brave", "exa"]), "user", server, peer);
    expect(await titles(web)).toEqual(["server"]);
    expect(await titles(web)).toEqual(["server"]);
    // Exa rests after its 429; Brave is tried both times.
    expect(peer.keys).toEqual(["own-secret-brave", "own-secret-exa", "own-secret-brave"]);
  });

  it("uses the server's search without a connection", async () => {
    const peer = network({});
    const web = webWithAccountSearch(account([]), "user", server, peer);
    expect(await titles(web)).toEqual(["server"]);
    expect(peer.fetch).not.toHaveBeenCalled();
  });
});
