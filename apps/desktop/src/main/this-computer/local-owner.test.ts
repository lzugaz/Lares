import { LOCAL_OWNER_KEY_HEADER, localOwnerKey } from "@lares/core/node/local-owner";
import { describe, expect, it, vi } from "vitest";
import {
  hasLocalOwnerSession,
  keepLocalOwnerSignedIn,
  renewLocalOwnerOnFocus,
  signInLocalOwner,
} from "./local-owner.js";

const stackToken = "ab".repeat(32);
const webUrl = "http://127.0.0.1:45173";

function answer(status: number, cookies: string[] = []) {
  const headers = new Headers();
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response("{}", { status, headers });
}

describe("signInLocalOwner", () => {
  it("proves the key in a header, never the URL, and keeps the session cookie for this origin", async () => {
    const fetch = vi.fn(async () =>
      answer(200, [
        "lares.session_token=abc%2Bdef.sig; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax",
        "lares.session_data=xyz; Path=/; HttpOnly; SameSite=Strict",
      ]),
    );
    const set = vi.fn(async () => undefined);
    await expect(
      signInLocalOwner({ set }, `${webUrl}/app`, stackToken, { fetch, now: () => 1_000_000 }),
    ).resolves.toBe(true);

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${webUrl}/api/auth/local-owner/sign-in`);
    expect(url).not.toContain(localOwnerKey(stackToken));
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect((init.headers as Record<string, string>)[LOCAL_OWNER_KEY_HEADER]).toBe(
      localOwnerKey(stackToken),
    );
    // The key is derived: the stack token itself never leaves the app.
    expect(JSON.stringify(init)).not.toContain(stackToken);
    expect(set).toHaveBeenCalledWith({
      url: webUrl,
      name: "lares.session_token",
      value: "abc%2Bdef.sig",
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      expirationDate: 1_000_000 / 1000 + 604800,
    });
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ sameSite: "strict" }));
  });

  it.each([
    ["a refusal", () => answer(403)],
    ["an answer without a cookie", () => answer(200)],
  ])("reports no session after %s", async (_name, respond) => {
    const set = vi.fn(async () => undefined);
    await expect(
      signInLocalOwner({ set }, webUrl, stackToken, { fetch: async () => respond() }),
    ).resolves.toBe(false);
    expect(set).not.toHaveBeenCalled();
  });

  it("reports no session when the server cannot be reached", async () => {
    const set = vi.fn(async () => undefined);
    await expect(
      signInLocalOwner({ set }, webUrl, stackToken, {
        fetch: async () => {
          throw new Error("ECONNREFUSED");
        },
      }),
    ).resolves.toBe(false);
  });
});

describe("renewLocalOwnerOnFocus", () => {
  it("checks again on a focus after half an hour, only for the local stack", async () => {
    let focus = () => {};
    let clock = 0;
    let local = true;
    const signIn = vi.fn(async () => true);
    renewLocalOwnerOnFocus(
      {
        on: (_event: string, listener: () => void) => {
          focus = listener;
        },
      } as never,
      () => local,
      signIn,
      () => clock,
    );
    focus();
    clock = 29 * 60 * 1000;
    focus();
    expect(signIn).not.toHaveBeenCalled();
    clock = 31 * 60 * 1000;
    local = false;
    focus();
    expect(signIn).not.toHaveBeenCalled();
    local = true;
    focus();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(1));
    focus();
    expect(signIn).toHaveBeenCalledTimes(1);
  });
});

describe("hasLocalOwnerSession", () => {
  const json = (body: unknown) => async () => new Response(JSON.stringify(body));
  it("is true only for a session that names a user, and sends no key", async () => {
    const fetch = vi.fn(json({ user: { id: "u" }, session: {} }));
    await expect(hasLocalOwnerSession(webUrl, fetch)).resolves.toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${webUrl}/api/auth/get-session`);
    expect(JSON.stringify(init)).not.toContain("local-owner-key");
    await expect(hasLocalOwnerSession(webUrl, json(null))).resolves.toBe(false);
    await expect(hasLocalOwnerSession(webUrl, json({}))).resolves.toBe(false);
    await expect(
      hasLocalOwnerSession(webUrl, async () => {
        throw new Error("down");
      }),
    ).resolves.toBe(false);
  });
});

describe("keepLocalOwnerSignedIn", () => {
  const windowWith = (body: unknown) => {
    const reload = vi.fn();
    const session = { fetch: async () => new Response(JSON.stringify(body)) };
    return {
      reload,
      window: { isDestroyed: () => false, webContents: { session, reload } } as never,
    };
  };
  it("leaves a signed-in window alone", async () => {
    const { window, reload } = windowWith({ user: { id: "u" } });
    const signIn = vi.fn(async () => true);
    await expect(keepLocalOwnerSignedIn(window, webUrl, signIn)).resolves.toBe(true);
    expect(signIn).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
  it("signs a signed-out window in again and reloads it, or reports failure", async () => {
    const { window, reload } = windowWith(null);
    await expect(keepLocalOwnerSignedIn(window, webUrl, async () => false)).resolves.toBe(false);
    expect(reload).not.toHaveBeenCalled();
    await expect(keepLocalOwnerSignedIn(window, webUrl, async () => true)).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
