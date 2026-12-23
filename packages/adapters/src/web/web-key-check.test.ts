import { MODEL_KEY_REJECTED_ERROR } from "@lares/contracts";
import { describe, expect, it, vi } from "vitest";
import { verifyCatalogProviderApiKey } from "../runtime/pi/models/pi-models.js";

const verify = (provider: string, response: () => Response) => {
  const fetch = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => response());
  return {
    fetch,
    done: verifyCatalogProviderApiKey({ provider, apiKey: "fake-search-key" }, fetch),
  };
};

describe("web search key check", () => {
  it.each([
    ["exa", 401, ""],
    ["octen", 403, ""],
    ["brave", 422, '{"error":{"code":"SUBSCRIPTION_TOKEN_INVALID"}}'],
  ])("refuses a key %s rejects with %i", async (provider, status, body) => {
    await expect(verify(provider, () => new Response(body, { status })).done).rejects.toThrow(
      MODEL_KEY_REJECTED_ERROR,
    );
  });

  it.each([
    ["answers", 200],
    ["is rate limited", 429],
    ["is down", 503],
    ["refuses the request itself", 422],
  ])("saves the key when the provider %s", async (_case, status) => {
    const check = verify("brave", () =>
      status === 200
        ? Response.json({ grounding: { generic: [] } })
        : new Response("{}", { status }),
    );
    await expect(check.done).resolves.toBeUndefined();
    expect(check.fetch).toHaveBeenCalledOnce();
    const [url, init] = check.fetch.mock.calls[0]!;
    expect(String(url)).not.toContain("fake-search-key");
    expect(new Headers(init?.headers).get("x-subscription-token")).toBe("fake-search-key");
  });
});
