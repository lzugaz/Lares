import type { SecretStore } from "@lares/adapter-kit";
import type { PrismaClient } from "@lares/db";
import { describe, expect, it } from "vitest";
import {
  connectOwnerPush,
  contactOwner,
  newNtfyTopic,
  ownerContactStatus,
  sendOwnerContactCode,
  setOwnerContactNotify,
  verifyOwnerContact,
} from "./owner-contact.js";

type Row = Record<string, unknown> & { userId: string; secretId: string };

/** An in-memory stand-in for the two tables and the secret store the flow touches. */
function fake() {
  let row: Row | null = null;
  const secrets = new Map<string, string>();
  const posts: { url: string; headers: Headers; body: string }[] = [];
  const tx = {
    $executeRaw: async () => 0,
    userOwnerContact: {
      findUnique: async () => row,
      upsert: async ({ create, update }: { create: Row; update: Row }) =>
        (row = row ? Object.assign(row, update) : { sentInWindow: 0, ...create }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        const { sentInWindow, ...rest } = data;
        const bump = (sentInWindow as { increment?: number } | number | undefined) ?? 0;
        Object.assign(row ?? {}, rest, {
          sentInWindow:
            typeof bump === "number"
              ? bump
              : Number(row?.sentInWindow ?? 0) + (bump.increment ?? 0),
        });
        return row;
      },
    },
    secret: {
      create: async ({ data }: { data: { id: string; ciphertext: string } }) => {
        secrets.set(data.id, data.ciphertext);
      },
      findFirst: async ({ where }: { where: { id: string } }) =>
        secrets.has(where.id) ? { id: where.id, ciphertext: secrets.get(where.id) } : null,
      deleteMany: async ({ where }: { where: { id: string } }) => {
        secrets.delete(where.id);
      },
    },
  };
  const prisma = {
    ...tx,
    $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx),
  } as unknown as PrismaClient;
  const secretStore = {
    put: async (plaintext: string) => ({ id: `secret-${secrets.size + 1}`, ciphertext: plaintext }),
    load: async (ciphertext: string) => ciphertext,
  } as unknown as SecretStore;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    posts.push({ url, headers: new Headers(init.headers), body: String(init.body) });
    return new Response("{}");
  }) as unknown as typeof fetch;
  return { deps: { prisma, secretStore, fetch: fetchImpl }, posts };
}

const actor = { userId: "user-1", spaceId: "space-1" };

describe("ntfy owner contact", () => {
  it("makes long unguessable topics", () => {
    const topics = new Set(Array.from({ length: 50 }, newNtfyTopic));
    expect(topics.size).toBe(50);
    for (const topic of topics) expect(topic).toMatch(/^lares-[a-z2-7]{24}$/);
  });

  it("connects, proves delivery with a code, then notifies urgently on a call", async () => {
    const { deps, posts } = fake();
    const connected = await connectOwnerPush(deps, actor, { token: "tk_secret" });
    expect(connected).toMatchObject({ connected: true, provider: "ntfy", verified: false });
    expect(connected.codePending).toBe(false);
    expect(connected.push?.server).toBe("https://ntfy.sh");
    const topic = connected.push?.topic ?? "";
    expect(topic).toMatch(/^lares-/);
    expect(posts).toHaveLength(0);

    await expect(setOwnerContactNotify(deps, actor.userId, "text")).rejects.toThrow();

    const sent = await sendOwnerContactCode(deps, actor.userId);
    expect(sent.codePending).toBe(true);
    expect(posts[0]?.url).toBe(`https://ntfy.sh/${topic}`);
    expect(posts[0]?.headers.get("Authorization")).toBe("Bearer tk_secret");
    const code = /(\d{6})$/.exec(posts[0]?.body ?? "")?.[1] ?? "";

    await expect(
      verifyOwnerContact(deps, actor.userId, "000000" === code ? "111111" : "000000"),
    ).rejects.toThrow("not right");
    expect((await verifyOwnerContact(deps, actor.userId, code)).verified).toBe(true);
    await setOwnerContactNotify(deps, actor.userId, "call");

    expect(
      await contactOwner(deps, actor.userId, {
        channel: "call",
        message: "Approve?",
        from: "Scout",
      }),
    ).toEqual({ ok: true });
    expect(posts[1]?.headers.get("Priority")).toBe("urgent");
    expect(posts[1]?.body).toBe("Approve?");
    expect((await ownerContactStatus(deps, actor.userId)).phoneNumber).toBeUndefined();
  });

  it("refuses a server that is not https or carries credentials", async () => {
    const { deps } = fake();
    for (const server of [
      "http://ntfy.example.test",
      "https://u:p@ntfy.example.test",
      "https://x/?a=1",
    ]) {
      await expect(connectOwnerPush(deps, actor, { server })).rejects.toThrow("https");
    }
    expect(
      (await connectOwnerPush(deps, actor, { server: "https://ntfy.example.test/" })).push?.server,
    ).toBe("https://ntfy.example.test");
  });
});
