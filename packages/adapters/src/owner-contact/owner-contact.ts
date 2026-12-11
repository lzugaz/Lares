import { randomInt, timingSafeEqual } from "node:crypto";
import type {
  AdapterContext,
  OwnerContactCredentials,
  OwnerContactProvider,
  SecretStore,
} from "@rakazo/adapter-kit";
import type { OwnerContactChannel, OwnerContactStatus } from "@rakazo/contracts";
import { OWNER_PHONE_PATTERN } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { advisoryLock } from "../locks/advisory-lock.js";
import {
  createOwnerContactProvider,
  isOwnerContactProviderId,
  OWNER_CONTACT_CATALOG,
} from "../providers/owner-contact/owner-contact-factory.js";
import { credentialDigest } from "../secrets/credential-digest.js";

interface OwnerContactDeps {
  prisma: PrismaClient;
  secretStore: SecretStore;
}

type Actor = { userId: string; spaceId: string };

/** Texts and calls to the owner, including verification codes, in any one hour. */
export const OWNER_CONTACT_PER_HOUR = 6;
const WINDOW_MS = 60 * 60_000;
const CODE_TTL_MS = 10 * 60_000;
const MAX_CODE_ATTEMPTS = 5;
const MESSAGE_MAX = 280;
const SEND_TIMEOUT_MS = 20_000;

const NOT_ENABLED =
  "The owner has not turned on texts or calls from bots, or has not verified their number. Tell them in chat instead.";

function context(actor: Actor): AdapterContext {
  return {
    operationId: "owner-contact",
    traceId: "owner-contact",
    spaceId: actor.spaceId,
    userId: actor.userId,
    signal: new AbortController().signal,
  };
}

function statusOf(
  row: { phoneNumber: string; verifiedAt: Date | null; notifyChannel: string | null } | null,
): OwnerContactStatus {
  const providers = OWNER_CONTACT_CATALOG.map((entry) => ({ id: entry.id, name: entry.name }));
  if (!row) return { providers, connected: false, verified: false, notify: "off" };
  return {
    providers,
    connected: true,
    phoneNumber: row.phoneNumber,
    verified: Boolean(row.verifiedAt),
    notify:
      row.notifyChannel === "text" || row.notifyChannel === "call" ? row.notifyChannel : "off",
  };
}

export async function ownerContactStatus(
  deps: OwnerContactDeps,
  userId: string,
): Promise<OwnerContactStatus> {
  return statusOf(await deps.prisma.userOwnerContact.findUnique({ where: { userId } }));
}

/** Counts one send against the owner's hourly allowance; false when it is used up. */
async function reserveSend(prisma: PrismaClient, userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "owner-contact", userId);
    const row = await tx.userOwnerContact.findUnique({
      where: { userId },
      select: { windowStartedAt: true, sentInWindow: true },
    });
    if (!row) return false;
    const now = new Date();
    const fresh =
      !row.windowStartedAt || now.getTime() - row.windowStartedAt.getTime() >= WINDOW_MS;
    if (!fresh && row.sentInWindow >= OWNER_CONTACT_PER_HOUR) return false;
    await tx.userOwnerContact.update({
      where: { userId },
      data: fresh ? { windowStartedAt: now, sentInWindow: 1 } : { sentInWindow: { increment: 1 } },
    });
    return true;
  });
}

async function loadProvider(
  deps: OwnerContactDeps,
  row: { userId: string; provider: string; secretId: string },
): Promise<OwnerContactProvider | null> {
  if (!isOwnerContactProviderId(row.provider)) return null;
  const secret = await deps.prisma.secret.findFirst({
    where: { id: row.secretId, userId: row.userId, spaceId: null },
  });
  if (!secret) return null;
  const credentials = JSON.parse(
    await deps.secretStore.load(secret.ciphertext, secret.id),
  ) as OwnerContactCredentials;
  return createOwnerContactProvider(row.provider, credentials);
}

/**
 * Saves the owner's provider account and number, and texts the number a code. Nothing is kept
 * unless the provider accepts the text, and the number stays unverified until the code is entered.
 */
export async function connectOwnerContact(
  deps: OwnerContactDeps,
  actor: Actor,
  input: { provider: string; phoneNumber: string } & OwnerContactCredentials,
): Promise<OwnerContactStatus> {
  if (!isOwnerContactProviderId(input.provider)) {
    throw new ClientError("BAD_REQUEST", "That phone provider is not supported.");
  }
  if (!OWNER_PHONE_PATTERN.test(input.phoneNumber) || !OWNER_PHONE_PATTERN.test(input.fromNumber)) {
    throw new ClientError(
      "BAD_REQUEST",
      "Enter phone numbers with a country code, like +15551234567.",
    );
  }
  const existing = await deps.prisma.userOwnerContact.findUnique({
    where: { userId: actor.userId },
  });
  if (existing && !(await reserveSend(deps.prisma, actor.userId))) {
    throw new ClientError("TOO_MANY_REQUESTS", "Too many texts to that number. Try again later.");
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const credentials = {
    accountSid: input.accountSid,
    authToken: input.authToken,
    fromNumber: input.fromNumber,
  };
  const provider = await createOwnerContactProvider(input.provider, credentials);
  try {
    await provider.sendText(
      input.phoneNumber,
      `Lares verification code: ${code}`,
      AbortSignal.timeout(SEND_TIMEOUT_MS),
    );
  } catch (error) {
    getLogger().warn("owner_contact.verification_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    throw new ClientError(
      "BAD_REQUEST",
      "The phone provider did not accept these details. Check the account SID, auth token and numbers.",
    );
  }
  const stored = await deps.secretStore.put(JSON.stringify(credentials), context(actor));
  const row = await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "owner-contact", actor.userId);
    await tx.secret.create({
      data: {
        id: stored.id,
        userId: actor.userId,
        spaceId: null,
        kind: "owner_contact",
        ciphertext: stored.ciphertext,
      },
    });
    const data = {
      provider: input.provider,
      secretId: stored.id,
      phoneNumber: input.phoneNumber,
      verifiedAt: null,
      notifyChannel: null,
      codeHash: credentialDigest(code),
      codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
      wrongCodes: 0,
    };
    const saved = await tx.userOwnerContact.upsert({
      where: { userId: actor.userId },
      create: { userId: actor.userId, ...data, windowStartedAt: new Date(), sentInWindow: 1 },
      update: data,
    });
    if (existing) await tx.secret.deleteMany({ where: { id: existing.secretId } });
    return saved;
  });
  return statusOf(row);
}

export async function verifyOwnerContact(
  deps: OwnerContactDeps,
  userId: string,
  code: string,
): Promise<OwnerContactStatus> {
  return deps.prisma
    .$transaction(async (tx) => {
      await advisoryLock(tx, "owner-contact", userId);
      const row = await tx.userOwnerContact.findUnique({ where: { userId } });
      if (!row) throw new ClientError("NOT_FOUND", "Connect a phone provider first.");
      if (row.verifiedAt) return statusOf(row);
      if (
        !row.codeHash ||
        !row.codeExpiresAt ||
        row.codeExpiresAt.getTime() < Date.now() ||
        row.wrongCodes >= MAX_CODE_ATTEMPTS
      ) {
        throw new ClientError(
          "BAD_REQUEST",
          "That code has expired. Connect again to get a new one.",
        );
      }
      const expected = Buffer.from(row.codeHash);
      const actual = Buffer.from(credentialDigest(code));
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await tx.userOwnerContact.update({
          where: { userId },
          data: { wrongCodes: { increment: 1 } },
        });
        // The attempt count must persist, so refuse by returning rather than throwing.
        return null;
      }
      const verified = await tx.userOwnerContact.update({
        where: { userId },
        data: { verifiedAt: new Date(), codeHash: null, codeExpiresAt: null, wrongCodes: 0 },
      });
      return statusOf(verified);
    })
    .then((status) => {
      if (!status) throw new ClientError("BAD_REQUEST", "That code is not right.");
      return status;
    });
}

export async function setOwnerContactNotify(
  deps: OwnerContactDeps,
  userId: string,
  channel: OwnerContactChannel,
): Promise<OwnerContactStatus> {
  const row = await deps.prisma.userOwnerContact.findUnique({ where: { userId } });
  if (!row?.verifiedAt) throw new ClientError("BAD_REQUEST", "Verify your phone number first.");
  return statusOf(
    await deps.prisma.userOwnerContact.update({
      where: { userId },
      data: { notifyChannel: channel === "off" ? null : channel },
    }),
  );
}

export async function disconnectOwnerContact(
  deps: OwnerContactDeps,
  userId: string,
): Promise<OwnerContactStatus> {
  await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "owner-contact", userId);
    const row = await tx.userOwnerContact.findUnique({ where: { userId } });
    if (!row) return;
    await tx.userOwnerContact.delete({ where: { userId } });
    await tx.secret.deleteMany({ where: { id: row.secretId } });
  });
  return statusOf(null);
}

/** Whether a bot may text or call this user: verified, and the owner opted in. */
export async function ownerContactEnabled(
  prisma: Pick<PrismaClient, "userOwnerContact">,
  userId: string,
): Promise<boolean> {
  const row = await prisma.userOwnerContact.findUnique({
    where: { userId },
    select: { verifiedAt: true, notifyChannel: true },
  });
  return Boolean(row?.verifiedAt && row.notifyChannel);
}

/** One line of plain text a phone can show or speak. */
function plainLine(value: string) {
  return value
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MESSAGE_MAX);
}

/**
 * Texts or calls the user's own verified number, never any other, and only after they chose to
 * be reached. The destination is read from their saved contact, not from the caller.
 */
export async function contactOwner(
  deps: OwnerContactDeps,
  userId: string,
  input: { channel: OwnerContactChannel; message: string; from?: string },
): Promise<{ ok: true } | { error: string }> {
  const message = plainLine(input.message);
  if (!message) return { error: "message is required" };
  if (input.channel !== "text" && input.channel !== "call") {
    return { error: "channel must be text or call" };
  }
  const row = await deps.prisma.userOwnerContact.findUnique({ where: { userId } });
  if (!row?.verifiedAt || !row.notifyChannel) return { error: NOT_ENABLED };
  const provider = await loadProvider(deps, row).catch((error: unknown) => {
    getLogger().warn("owner_contact.provider_unavailable", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return null;
  });
  if (!provider)
    return { error: "The owner's phone provider is not set up. Send a message instead." };
  if (!(await reserveSend(deps.prisma, userId))) {
    return {
      error: "You have contacted the owner's phone too often. Wait, or send a message instead.",
    };
  }
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  const sender = plainLine(input.from ?? "");
  try {
    if (input.channel === "text") {
      await provider.sendText(
        row.phoneNumber,
        `Lares${sender ? ` (${sender})` : ""}: ${message}`,
        signal,
      );
    } else {
      await provider.placeCall(
        row.phoneNumber,
        `This is Lares${sender ? `, from ${sender}` : ""}. ${message}`,
        signal,
      );
    }
  } catch (error) {
    getLogger().warn("owner_contact.send_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return { error: "Could not reach the owner's phone. Send a message instead." };
  }
  return { ok: true };
}

/** Reaches the user by the channel they chose for "a bot needs me"; never throws. */
export async function alertOwnerNeeded(
  deps: OwnerContactDeps,
  userId: string,
  text: string,
): Promise<void> {
  const row = await deps.prisma.userOwnerContact.findUnique({
    where: { userId },
    select: { notifyChannel: true },
  });
  if (row?.notifyChannel !== "text" && row?.notifyChannel !== "call") return;
  await contactOwner(deps, userId, {
    channel: row.notifyChannel,
    message: text,
  });
}
