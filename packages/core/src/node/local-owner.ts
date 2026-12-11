import { createHmac, timingSafeEqual } from "node:crypto";

/** Where the desktop app's main process proves it holds the local owner key. */
export const LOCAL_OWNER_SIGN_IN_PATH = "/api/auth/local-owner/sign-in";
/** The request header that carries the key; it never appears in a URL, so history and logs miss it. */
export const LOCAL_OWNER_KEY_HEADER = "x-lares-local-owner-key";

const KEY = /^[a-f0-9]{64}$/;

/**
 * The key that lets the desktop app's main process sign in as the owner of the stack it runs.
 * Derived from the private stack token, so the token's other uses (stack identity, host settings)
 * and this key cannot stand in for each other.
 */
export function localOwnerKey(stackToken: string): string {
  return createHmac("sha256", stackToken).update("lares:local-owner").digest("hex");
}

/** True when `supplied` is exactly the key derived from `stackToken`. */
export function isLocalOwnerKey(stackToken: string, supplied: unknown): boolean {
  if (typeof supplied !== "string" || !KEY.test(supplied)) return false;
  const expected = localOwnerKey(stackToken);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied));
}
