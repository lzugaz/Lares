import type { WebProvider } from "@lares/adapter-kit";
import { WebProviderBusyError } from "@lares/adapter-kit";
import type { PrismaClient } from "@lares/db";
import { newestModelCredentialOrder } from "@lares/db";
import type { ConnectionSecretDeps } from "../models/connection-secret.js";
import { loadConnectionApiKey } from "../models/connection-secret.js";
import {
  modelProviderAllowed,
  modelProviderAllowlist,
} from "../models/model-provider-allowlist.js";
import { modelProviderDefinition, modelProviders } from "../models/model-provider-registry.js";
import { webWithProviderFallbacks } from "./web-fetch-fallback.js";
import { createKeyedWebProvider } from "./web-provider-factory.js";

interface AccountWebSearchDeps extends ConnectionSecretDeps {
  prisma: Pick<PrismaClient, "userModelCredential" | "secret">;
}

type Network = Parameters<typeof createKeyedWebProvider>[2];

/**
 * A run's web provider: searches go to the owner's connected search providers, newest first,
 * then to the server's. Page reading stays with the server's. The connections are read on the
 * first search.
 */
export function webWithAccountSearch(
  deps: AccountWebSearchDeps,
  userId: string,
  server: WebProvider,
  network?: Network,
): WebProvider {
  let search: Promise<WebProvider["search"]> | undefined;
  return {
    describe: () => server.describe(),
    fetch: server.fetch.bind(server),
    product: server.product?.bind(server),
    async search(request, context) {
      // A failed lookup is not kept, so a later search in the same run tries it again.
      search ??= accountSearch(deps, userId, server, network).catch((error: unknown) => {
        search = undefined;
        throw error;
      });
      return (await search)(request, context);
    },
  };
}

async function accountSearch(
  deps: AccountWebSearchDeps,
  userId: string,
  server: WebProvider,
  network: Network,
): Promise<WebProvider["search"]> {
  const allowlist = modelProviderAllowlist();
  const searchProviders = Object.keys(modelProviders).filter(
    (id) => modelProviderDefinition(id)?.webSearch && modelProviderAllowed(allowlist, id),
  );
  const connections = await deps.prisma.userModelCredential.findMany({
    where: { userId, provider: { in: searchProviders } },
    orderBy: newestModelCredentialOrder,
    select: { id: true, provider: true, secretId: true },
  });
  const own: WebProvider[] = [];
  for (const connection of connections) {
    const secret = await loadConnectionApiKey(deps, userId, connection);
    if (!secret) continue;
    own.push(busyWhenEmpty(createKeyedWebProvider(connection.provider, secret.key, network)));
  }
  const [first, ...rest] = own;
  if (!first) return server.search.bind(server);
  return webWithProviderFallbacks([first, ...rest, server], [server], server).search;
}

/** No results moves on to the next provider, without resting this one for later searches. */
function busyWhenEmpty(provider: WebProvider): WebProvider {
  return {
    describe: () => provider.describe(),
    fetch: provider.fetch.bind(provider),
    async search(request, context) {
      const hits = await provider.search(request, context);
      if (hits.length) return hits;
      throw new WebProviderBusyError("Web search returned no results.", { retryAfterMs: 0 });
    },
  };
}
