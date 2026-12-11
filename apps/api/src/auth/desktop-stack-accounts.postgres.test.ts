import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeSandboxProvider } from "@rakazo/adapters";
import { LOCAL_OWNER_KEY_HEADER, localOwnerKey } from "@rakazo/core/node/local-owner";
import { runAsSystem } from "@rakazo/db";
import { expect, it } from "vitest";
import { createApp } from "../app.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;
const webOrigin = "http://127.0.0.1:5173";
const stackToken = "cd".repeat(32);

const peer = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });

it.skipIf(!databaseUrl)(
  "the stack on this computer signs in its owner for the app that holds the key, and nobody else",
  async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "lares-local-owner-"));
    const handles = await createApp({
      databaseUrl: databaseUrl!,
      dataDir,
      sandboxProvider: "docker",
      sandbox: new FakeSandboxProvider(),
      desktopStackToken: stackToken,
      agentRuntime: "scripted",
      wakeupDriver: "memory",
      // Even a deployment that left signups open has none on this computer.
      signupsEnabled: "true",
      signupAllowlist: "",
      webOrigin,
      authUrl: webOrigin,
    });
    const signIn = (headers: Record<string, string>, address: string | null = "127.0.0.1") =>
      handles.app.request(
        "/api/auth/local-owner/sign-in",
        { method: "POST", headers },
        address === null ? undefined : peer(address),
      );
    const key = { [LOCAL_OWNER_KEY_HEADER]: localOwnerKey(stackToken) };
    try {
      // No key, a wrong key, the stack token itself and another stack's key are all refused alike.
      const wrongKeys: Record<string, string>[] = [
        {},
        { [LOCAL_OWNER_KEY_HEADER]: "0".repeat(64) },
        { [LOCAL_OWNER_KEY_HEADER]: stackToken },
        { [LOCAL_OWNER_KEY_HEADER]: localOwnerKey("ab".repeat(32)) },
      ];
      for (const headers of wrongKeys) {
        const refused = await signIn(headers);
        expect(refused.status).toBe(403);
        expect(refused.headers.get("set-cookie")).toBeNull();
        expect(await refused.json()).toMatchObject({ code: "LOCAL_OWNER_UNAVAILABLE" });
      }
      // The right key from elsewhere: another address, a spoofed forwarded address, a foreign
      // page's origin, or no socket at all.
      expect((await signIn(key, "192.0.2.10")).status).toBe(403);
      expect((await signIn({ ...key, "x-forwarded-for": "198.51.100.7" })).status).toBe(403);
      expect((await signIn({ ...key, origin: "https://attacker.example" })).status).toBe(403);
      expect((await signIn(key, null)).status).toBe(403);
      const none = await runAsSystem("count owners before sign-in", () =>
        handles.prisma.user.count({ where: { email: "owner@local.invalid" } }),
      );
      expect(none).toBeLessThanOrEqual(1);

      const first = await signIn(key);
      expect(first.status).toBe(200);
      expect(first.headers.get("cache-control")).toBe("no-store");
      const cookie = sessionCookieHeader(first);
      // Signing in again, as after a restart, gives a session for the same owner.
      const second = await signIn(key);
      expect(second.status).toBe(200);
      const owners = await runAsSystem("count owners", () =>
        handles.prisma.user.count({ where: { email: "owner@local.invalid" } }),
      );
      expect(owners).toBe(1);

      const me = await handles.app.request("/rpc/me", {
        method: "POST",
        headers: { "content-type": "application/json", cookie, origin: webOrigin },
        body: JSON.stringify({ json: {} }),
      });
      expect(me.status).toBe(200);

      const capabilities = await (await handles.app.request("/api/auth/capabilities")).json();
      expect(capabilities).toMatchObject({
        localOwner: true,
        billing: false,
        registrationOpen: false,
        passkeyRpId: null,
      });

      // Nobody creates an account here.
      const signup = await handles.app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: webOrigin },
        body: JSON.stringify({
          email: "stranger@example.test",
          password: "test-password-123",
          name: "Stranger",
        }),
      });
      expect(signup.status).toBe(400);
      expect(await signup.json()).toMatchObject({ code: "REGISTRATION_CLOSED" });
    } finally {
      await handles.stop();
      await rm(dataDir, { recursive: true, force: true });
    }
  },
);

function sessionCookieHeader(response: Response) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}
