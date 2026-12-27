/** What this computer's server says about a paired phone's session. */
const SESSION_TIMEOUT_MS = 10_000;

export function sessionLookup(origin: () => string) {
  /** Null when the server has no such session; undefined when it could not say. */
  async function read(token: string): Promise<{ id: string } | null | undefined> {
    try {
      // Without refresh: looking must not keep a phone's session alive.
      const response = await fetch(`${origin()}/api/auth/get-session?disableRefresh=true`, {
        headers: { authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(SESSION_TIMEOUT_MS),
      });
      if (response.status !== 200) return undefined;
      const body = (await response.json()) as { session?: { id?: unknown } } | null;
      if (body === null) return null;
      return typeof body.session?.id === "string" ? { id: body.session.id } : undefined;
    } catch {
      // Stopped, restarting or unreachable: none of these says anything about the session.
      return undefined;
    }
  }
  return {
    sessionIdOf: async (token: string) => (await read(token))?.id ?? null,
    /** True only when the server answered that the session no longer exists. */
    sessionGone: async (token: string) => (await read(token)) === null,
  };
}
