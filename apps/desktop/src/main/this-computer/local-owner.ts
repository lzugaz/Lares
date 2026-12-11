import {
  LOCAL_OWNER_KEY_HEADER,
  LOCAL_OWNER_SIGN_IN_PATH,
  localOwnerKey,
} from "@rakazo/core/node/local-owner";
import { bestEffort } from "@rakazo/logging";
import type { BrowserWindow, Session } from "electron";

const SIGN_IN_TIMEOUT_MS = 10_000;

type Fetch = (input: string, init: RequestInit) => Promise<Response>;
type CookieJar = Pick<Session["cookies"], "set">;

/**
 * One cookie of a `Set-Cookie` header as the cookie jar takes it. The jar is the app window's own
 * session, so the cookie is stored host-only for the origin that sent it.
 */
function parseSetCookie(header: string, origin: string, now: number) {
  const [pair = "", ...attributes] = header.split(";").map((part) => part.trim());
  const separator = pair.indexOf("=");
  if (separator <= 0) return null;
  const cookie: Parameters<CookieJar["set"]>[0] = {
    url: origin,
    name: pair.slice(0, separator),
    value: pair.slice(separator + 1),
    path: "/",
  };
  for (const attribute of attributes) {
    const [rawName = "", ...rest] = attribute.split("=");
    const value = rest.join("=");
    switch (rawName.toLowerCase()) {
      case "path":
        if (value.startsWith("/")) cookie.path = value;
        break;
      case "httponly":
        cookie.httpOnly = true;
        break;
      case "secure":
        cookie.secure = true;
        break;
      case "samesite": {
        const mode = value.toLowerCase();
        cookie.sameSite = mode === "strict" ? "strict" : mode === "none" ? "no_restriction" : "lax";
        break;
      }
      case "max-age":
        if (/^-?\d+$/.test(value)) cookie.expirationDate = (now + Number(value) * 1000) / 1000;
        break;
      case "expires": {
        const at = Date.parse(value);
        if (cookie.expirationDate === undefined && Number.isFinite(at)) {
          cookie.expirationDate = at / 1000;
        }
        break;
      }
    }
  }
  return cookie;
}

/**
 * Signs the app window in as the owner of the stack this app runs, with no form. The main process
 * proves it holds the key derived from the private stack token, in a header of a request the page
 * never sees, and keeps the session cookie the server answers with in the window's own session.
 * The key is never in a URL, so history and logs cannot hold it. Returns whether a session was set.
 */
export async function signInLocalOwner(
  cookies: CookieJar,
  localWebUrl: string,
  stackToken: string,
  deps: { fetch: Fetch; now?: () => number },
): Promise<boolean> {
  const origin = new URL(localWebUrl).origin;
  const response = await bestEffort(
    "sign the local owner in",
    deps.fetch(`${origin}${LOCAL_OWNER_SIGN_IN_PATH}`, {
      method: "POST",
      headers: { [LOCAL_OWNER_KEY_HEADER]: localOwnerKey(stackToken) },
      // No cookies out or in through the request itself: an old session cookie would make the
      // server ask for an Origin, and the answer is stored below instead.
      credentials: "omit",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(SIGN_IN_TIMEOUT_MS),
    }),
  );
  if (!response?.ok) return false;
  const now = deps.now?.() ?? Date.now();
  const parsed = response.headers
    .getSetCookie()
    .map((header) => parseSetCookie(header, origin, now))
    .filter((cookie) => cookie !== null);
  if (parsed.length === 0) return false;
  await Promise.all(parsed.map((cookie) => cookies.set(cookie)));
  return true;
}

/** How long a window may stay signed in before its next focus renews the owner's session. */
const RENEW_MS = 12 * 60 * 60 * 1000;

/** A long-open window renews the owner's session when it is next used, never sooner than needed. */
export function renewLocalOwnerOnFocus(
  window: Pick<BrowserWindow, "on">,
  showsLocalStack: () => boolean,
  signIn: () => Promise<boolean>,
  now: () => number = Date.now,
) {
  let signedInAt = now();
  window.on("focus", () => {
    if (!showsLocalStack() || now() - signedInAt < RENEW_MS) return;
    void bestEffort(
      "renew the local owner session",
      signIn().then((signedIn) => {
        if (signedIn) signedInAt = now();
      }),
    );
  });
}
