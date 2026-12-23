import { bestEffort } from "@lares/logging";
import type { ModelProviderDefinition } from "../models/model-provider-registry.js";
import { createKeyedWebProvider } from "./web-provider-factory.js";

/**
 * Runs one small search with the key. Like the model key checks, only a rejected key refuses
 * the save: a slow, busy or failing provider does not.
 */
export async function verifyWebSearchKey(
  provider: string,
  apiKey: string,
  rejectsKey: NonNullable<ModelProviderDefinition["webSearch"]>["rejectsKey"],
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<boolean> {
  let rejected = false;
  const observe: typeof fetch = async (input, init) => {
    const response = await fetchImpl(input, init);
    rejected ||=
      response.status === 401 ||
      response.status === 403 ||
      Boolean(await rejectsKey?.(response.clone()));
    return response;
  };
  const web = createKeyedWebProvider(provider, apiKey, { fetch: observe });
  await bestEffort(
    "test a web search key",
    web.search(
      { query: "test", maxResults: 1, signal },
      { operationId: "web-key", traceId: "web-key", spaceId: "", userId: "", signal },
    ),
  );
  return rejected;
}
