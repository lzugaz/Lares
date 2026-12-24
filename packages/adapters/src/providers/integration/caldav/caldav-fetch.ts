import { isCloudMetadataAddress, isLinkLocalAddress, isNonPublicAddress } from "@lares/contracts";
import { readResponseWithin } from "@lares/core";
import { registrableDomain } from "@lares/core/egress";
import { AccountError } from "../../../integrations/accounts/account-connector.js";
import { checkAccountHost, resolveHostname } from "../../../integrations/accounts/account-host.js";
import type { ResolveHostname } from "../../../network/network-address.js";
import { createCheckedProxyDispatcher } from "../../../network/proxy-dispatcher.js";
import { dispatcherFetch } from "../../../network/undici-fetch.js";

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;

type CalDavTransport = (url: URL, init: RequestInit) => Promise<Response>;

export interface CalDavFetchOptions {
  allowPrivate: boolean;
  resolve?: ResolveHostname;
  transport?: CalDavTransport;
}

/** Requests carry the password, so they stay with the server the person named. */
function sameSite(url: URL, base: URL): boolean {
  if (url.hostname === base.hostname) return true;
  const site = registrableDomain(url.hostname);
  return Boolean(site) && site === registrableDomain(base.hostname);
}

/**
 * The fetch a calendar client gets: HTTPS only, checked destinations, redirects followed only
 * within the server's own domain, and bounded response bodies.
 */
export function createCalDavFetch(
  base: URL,
  signal: AbortSignal,
  options: CalDavFetchOptions,
): { fetch: typeof globalThis.fetch; close: () => Promise<void> } {
  const dispatcher = createCheckedProxyDispatcher(
    options.resolve ?? resolveHostname,
    // Refuses a name that moved to a forbidden address between the check and the connection.
    (addresses) => {
      for (const { address } of addresses) {
        if (isCloudMetadataAddress(address) || isLinkLocalAddress(address))
          throw new AccountError("That server address is not allowed.");
        if (!options.allowPrivate && isNonPublicAddress(address))
          throw new AccountError("That server is on a private network.");
      }
    },
  );
  const transport: CalDavTransport =
    options.transport ??
    ((url, init) => dispatcherFetch(url, { ...init, dispatcher } as RequestInit));
  const request = async (input: string | URL | Request, init: RequestInit = {}) => {
    let url = new URL(input instanceof Request ? input.url : input);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (url.protocol !== "https:") throw new AccountError("Calendar servers must use HTTPS.");
      if (url.username || url.password || !sameSite(url, base))
        throw new AccountError(`The calendar server pointed elsewhere (${url.hostname}).`);
      await checkAccountHost(url.hostname, options);
      const response = await transport(url, { ...init, signal, redirect: "manual" });
      const location = response.headers.get("location");
      // Discovery asks to see the redirect itself.
      if (
        response.status < 300 ||
        response.status >= 400 ||
        !location ||
        init.redirect === "manual"
      )
        return bounded(response, url);
      await response.body?.cancel();
      url = new URL(location, url);
    }
    throw new AccountError("The calendar server redirected too many times.");
  };
  return { fetch: request as typeof globalThis.fetch, close: () => dispatcher.close() };
}

async function bounded(response: Response, url: URL): Promise<Response> {
  const body = response.body
    ? await readResponseWithin(response, {
        maxBytes: MAX_RESPONSE_BYTES,
        tooLargeMessage: "The calendar server sent too much data.",
      })
    : null;
  const copy = new Response(body?.byteLength ? (body as BodyInit) : null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
  Object.defineProperty(copy, "url", { value: url.href });
  return copy;
}
