import type { SecretStore } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { contactOwner, OWNER_CONTACT_PER_HOUR } from "./owner-contact.js";

type Row = {
  userId: string;
  provider: string;
  secretId: string;
  phoneNumber: string;
  verifiedAt: Date | null;
  notifyChannel: string | null;
  windowStartedAt: Date | null;
  sentInWindow: number;
};

const row = (patch: Partial<Row> = {}): Row => ({
  userId: "user-1",
  provider: "twilio",
  secretId: "secret-1",
  phoneNumber: "+15557654321",
  verifiedAt: new Date(),
  notifyChannel: "text",
  windowStartedAt: null,
  sentInWindow: 0,
  ...patch,
});

function setup(stored: Row | null) {
  const tx = {
    $executeRaw: async () => 0,
    userOwnerContact: {
      findUnique: async () => stored,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        const increment = (data.sentInWindow as { increment?: number } | undefined)?.increment;
        Object.assign(
          stored ?? {},
          data,
          increment ? { sentInWindow: (stored?.sentInWindow ?? 0) + increment } : {},
        );
      },
    },
  };
  const prisma = {
    userOwnerContact: tx.userOwnerContact,
    secret: { findFirst: async () => ({ id: "secret-1", ciphertext: "sealed" }) },
    $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  const secretStore = {
    load: async () =>
      JSON.stringify({
        accountSid: `AC${"0".repeat(32)}`,
        authToken: "token",
        fromNumber: "+15550001111",
      }),
  } as unknown as SecretStore;
  return { deps: { prisma, secretStore } };
}

function stubTwilio() {
  const bodies: URLSearchParams[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(new URLSearchParams(String(init.body)));
      return new Response("{}", { status: 201 });
    }),
  );
  return bodies;
}

afterEach(() => vi.unstubAllGlobals());

describe("contactOwner", () => {
  it("sends only to the saved verified number", async () => {
    const bodies = stubTwilio();
    const { deps } = setup(row());
    expect(
      await contactOwner(deps, "user-1", {
        channel: "text",
        message: "Need approval",
        from: "Scout",
      }),
    ).toEqual({ ok: true });
    expect(bodies[0]?.get("To")).toBe("+15557654321");
    expect(bodies[0]?.get("Body")).toBe("Lares (Scout): Need approval");
  });

  it.each([
    ["unverified", row({ verifiedAt: null })],
    ["not opted in", row({ notifyChannel: null })],
    ["not connected", null],
  ])("refuses when the owner is %s", async (_name, stored) => {
    const bodies = stubTwilio();
    const { deps } = setup(stored);
    const result = await contactOwner(deps, "user-1", { channel: "call", message: "Hello" });
    expect(result).toHaveProperty("error");
    expect(bodies).toHaveLength(0);
  });

  it("stops after the hourly allowance", async () => {
    const bodies = stubTwilio();
    const { deps } = setup(row());
    for (let i = 0; i < OWNER_CONTACT_PER_HOUR; i++) {
      expect(await contactOwner(deps, "user-1", { channel: "text", message: "Ping" })).toEqual({
        ok: true,
      });
    }
    expect(await contactOwner(deps, "user-1", { channel: "text", message: "Ping" })).toHaveProperty(
      "error",
    );
    expect(bodies).toHaveLength(OWNER_CONTACT_PER_HOUR);
  });
});
