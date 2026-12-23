/** How long a session lasts without a renewal: the app quit or lost the server. */
export const LIVE_TTL_MS = 60_000;
export const LIVE_RENEW_MS = 20_000;
/** A session nobody speaks to and no bot works in ends on its own. */
export const LIVE_IDLE_MS = 10 * 60_000;
/** Points on the shared picture are given in thousandths of its width and height. */
export const LIVE_POINT_SCALE = 1000;

const NONCE_PREFIX = "live:";

/** Ties a spoken message, and so the run it starts, to the session it was said in. */
export function liveClientNonce(sessionId: string, id: string): string {
  return `${NONCE_PREFIX}${sessionId}:${id}`;
}

export function liveSessionIdFromClientNonce(
  clientNonce: string | null | undefined,
): string | undefined {
  if (!clientNonce?.startsWith(NONCE_PREFIX)) return undefined;
  const rest = clientNonce.slice(NONCE_PREFIX.length);
  const end = rest.indexOf(":");
  return end > 0 ? rest.slice(0, end) : undefined;
}

export function liveSessionActive(
  session: { endedAt: Date | null; expiresAt: Date; lastActiveAt: Date },
  now: number = Date.now(),
): boolean {
  return (
    session.endedAt === null &&
    session.expiresAt.getTime() > now &&
    now - session.lastActiveAt.getTime() < LIVE_IDLE_MS
  );
}
