/**
 * The `fetch` for server requests. A computer paired for away from home has an address that only
 * this module understands; its requests go through the encrypted channel, everything else as usual.
 */
import { computerRoomId } from "@lares/contracts";

function computerUrl(input: Parameters<typeof fetch>[0]): URL | null {
  if (typeof input !== "string" && !(input instanceof URL)) return null;
  try {
    const url = new URL(input);
    return computerRoomId(url.origin) ? url : null;
  } catch {
    return null;
  }
}

export const computerFetch: typeof fetch = async (input, init) => {
  const url = computerUrl(input);
  if (!url) return fetch(input, init);
  // Loaded only for a paired computer: it needs native modules older builds lack.
  const { fetchFromComputer } = await import("./connections");
  return fetchFromComputer(url, init);
};
