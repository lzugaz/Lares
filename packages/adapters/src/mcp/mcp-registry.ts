import { McpRemoteEndpointSchema } from "@lares/contracts";
import { deadlineSignal } from "@lares/core";
import { bestEffort } from "@lares/logging";
import { z } from "zod";
import { readBoundedText } from "../integrations/connector-http.js";
import type { RemoteTransportDependencies } from "./remote-mcp.js";
import { createSafeRemoteFetch } from "./remote-mcp.js";

/** The official MCP registry's public listing; an open standard, so it needs no provider interface. */
const REGISTRY_SERVERS_URL = "https://registry.modelcontextprotocol.io/v0.1/servers";
const REGISTRY_TIMEOUT_MS = 8000;
const REGISTRY_MAX_BYTES = 1_000_000;
const MAX_CHOICES = 3;

type RegistryServer = {
  title: string;
  /** The registry namespace the publisher proved they own, such as `app.linear`. */
  publisher: string;
  repository?: string;
  description: string;
  endpoint: string;
  transport: "streamable_http" | "sse";
  /** The publisher's namespace or repository owner is the app itself. */
  official: boolean;
};

const RegistryResponseSchema = z.object({
  servers: z.array(
    z.object({
      server: z.object({
        name: z.string(),
        title: z.string().optional(),
        description: z.string().optional(),
        repository: z.object({ url: z.string().optional() }).optional(),
        remotes: z
          .array(
            z.object({
              type: z.string(),
              url: z.string(),
              headers: z.array(z.object({ isRequired: z.boolean().optional() })).optional(),
            }),
          )
          .optional(),
      }),
      _meta: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

/** Registry text is untrusted: one plain line, no control characters or markup. */
function plainRegistryText(value: string | undefined, max: number) {
  return (value ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>`[\]{}|\\]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function httpsUrl(value: string | undefined) {
  if (!value || !McpRemoteEndpointSchema.safeParse(value).success) return undefined;
  const url = new URL(value);
  return url.protocol === "https:" ? url : undefined;
}

function remoteFor(
  remotes: NonNullable<
    z.infer<typeof RegistryResponseSchema>["servers"][number]["server"]["remotes"]
  >,
) {
  const usable = remotes.flatMap((remote) => {
    const transport: RegistryServer["transport"] | null =
      remote.type === "streamable-http" ? "streamable_http" : remote.type === "sse" ? "sse" : null;
    const url = httpsUrl(remote.url);
    // A templated address or a required header needs details only the person has.
    if (!transport || !url || /[{}]/.test(remote.url) || remote.headers?.some((h) => h.isRequired))
      return [];
    return [{ endpoint: url.href, transport }];
  });
  return usable.find((remote) => remote.transport === "streamable_http") ?? usable[0];
}

/**
 * Remote servers in the official MCP registry that match an app name, the app's own publisher first.
 * `undefined` means the registry could not be reached.
 */
export async function searchMcpRegistry(
  app: string,
  http: RemoteTransportDependencies = {},
  signal?: AbortSignal,
): Promise<RegistryServer[] | undefined> {
  const query = slug(app);
  if (query.length < 3) return [];
  const safeFetch = createSafeRemoteFetch(http.fetch, http.resolveHostname);
  try {
    const url = new URL(REGISTRY_SERVERS_URL);
    url.searchParams.set("search", app.trim());
    url.searchParams.set("version", "latest");
    url.searchParams.set("limit", "40");
    const response = await safeFetch(url, {
      headers: { accept: "application/json" },
      signal: deadlineSignal(REGISTRY_TIMEOUT_MS, signal),
    });
    if (!response.ok) return undefined;
    const { text, truncated } = await readBoundedText(response, REGISTRY_MAX_BYTES);
    if (truncated) return undefined;
    const parsed = RegistryResponseSchema.parse(JSON.parse(text));
    const found: RegistryServer[] = [];
    for (const { server, _meta } of parsed.servers) {
      const status = (_meta?.["io.modelcontextprotocol.registry/official"] as { status?: string })
        ?.status;
      const remote = remoteFor(server.remotes ?? []);
      const title = plainRegistryText(server.title || server.name.split("/").at(-1), 80);
      if (!remote || (status && status !== "active") || !title) continue;
      const [namespace = "", ...rest] = server.name.split("/");
      if (!slug(`${title}${rest.join("")}`).includes(query) && !slug(namespace).includes(query))
        continue;
      const repository = httpsUrl(server.repository?.url);
      const repositoryOwner = repository?.pathname.split("/")[1] ?? "";
      const labels = namespace.split(".");
      // Reverse DNS: `app.linear` belongs to linear.app; `io.github.owner` to that GitHub account.
      const owner = namespace.startsWith("io.github.") ? labels.slice(2).join("") : labels.at(-1);
      found.push({
        title,
        publisher: plainRegistryText(namespace, 80),
        ...(repository ? { repository: plainRegistryText(repository.href, 200) } : {}),
        description: plainRegistryText(server.description, 160),
        ...remote,
        official: slug(owner ?? "") === query || slug(repositoryOwner) === query,
      });
    }
    return found
      .sort(
        (a, b) =>
          Number(b.official) - Number(a.official) ||
          Number(slug(b.title) === query) - Number(slug(a.title) === query),
      )
      .slice(0, MAX_CHOICES);
  } catch {
    return undefined;
  } finally {
    await bestEffort("close MCP registry client", safeFetch.close());
  }
}
