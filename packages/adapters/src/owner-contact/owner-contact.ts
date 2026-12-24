import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type {
  AdapterContext,
  NtfyCredentials,
  OwnerContactCredentials,
  OwnerContactProvider,
  SecretStore,
} from "@lares/adapter-kit";
import type { OwnerContactChannel, OwnerContactStatus } from "@lares/contracts";
import { OWNER_PHONE_PATTERN } from "@lares/contracts";
import { ClientError } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { getLogger } from "@lares/logging";
import { advisoryLock } from "../locks/advisory-lock.js";
import type { OwnerContactCredentialsById } from "../providers/owner-contact/owner-contact-factory.js";
import {
  createOwnerContactProvider,
  isOwnerContactProviderId,
  OWNER_CONTACT_CATALOG,
} from "../providers/owner-contact/owner-contact-factory.js";
import { credentialDigest } from "../secrets/credential-digest.js";

interface OwnerContactDeps {
  prisma: PrismaClient;
  secretStore: SecretStore;
  /** Test seam: replaces the network client of the owner's provider. */
  fetch?: typeof fetch;
}

type Actor = { userId: string; spaceId: string };

/** Texts and calls to the owner, including verification codes, in any one hour. */
export const OWNER_CONTACT_PER_HOUR = 6;
const WINDOW_MS = 60 * 60_000;
const CODE_TTL_MS = 10 * 60_000;
const MAX_CODE_ATTEMPTS = 5;
const MESSAGE_MAX = 280;
const SEND_TIMEOUT_MS = 20_000;
/** The public ntfy service, used unless the owner names their own server. */
const DEFAULT_NTFY_SERVER = "https://ntfy.sh";

const NOT_ENABLED =
  "The owner has not turned on texts or calls from bots, or has not verified their phone. Tell them in chat instead.";

function context(actor: Actor): AdapterContext {
  return {
    operationId: "owner-contact",
    traceId: "owner-contact",
    spaceId: actor.spaceId,
    userId: actor.userId,
    signal: new AbortController().signal,
  };
}

type ContactRow = {
  userId: string;
  provider: string;
  secretId: string;
  phoneNumber: string | null;
  verifiedAt: Date | null;
  notifyChannel: string | null;
  codeExpiresAt: Date | null;
  wrongCodes: number;
};

const providerCatalog = () =>
  OWNER_CONTACT_CATALOG.map((entry) => ({ id: entry.id, name: entry.name }));

/** A stored secret that cannot be read leaves the channel off; the error can quote it, so only its kind is logged. */
function unavailable(error: unknown): null {
  getLogger().warn("owner_contact.provider_unavailable", {
    error: error instanceof Error ? error.name : "unknown",
  });
  return null;
}

const DISCONNECTED: OwnerContactStatus = {
  providers: providerCatalog(),
  connected: false,
  verified: false,
  codePending: false,
  notify: "off",
};

async function loadCredentials<Id extends keyof OwnerContactCredentialsById>(
  deps: OwnerContactDeps,
  row: { userId: string; secretId: string },
): Promise<OwnerContactCredentialsById[Id] | null> {
  const secret = await deps.prisma.secret.findFirst({
    where: { id: row.secretId, userId: row.userId, spaceId: null },
  });
  if (!secret) return null;
  return JSON.parse(
    await deps.secretStore.load(secret.ciphertext, secret.id),
  ) as OwnerContactCredentialsById[Id];
}

async function statusOf(
  deps: OwnerContactDeps,
  row: ContactRow | null,
): Promise<OwnerContactStatus> {
  if (!row) return DISCONNECTED;
  // The topic is shown only to its owner, so they can subscribe their phone.
  const push =
    row.provider === "ntfy" ? await loadCredentials<"ntfy">(deps, row).catch(unavailable) : null;
  return {
    providers: DISCONNECTED.providers,
    connected: true,
    provider: row.provider,
    ...(row.phoneNumber ? { phoneNumber: row.phoneNumber } : {}),
    ...(push ? { push: { server: push.server, topic: push.topic } } : {}),
    verified: Boolean(row.verifiedAt),
    codePending: codeCanBeEntered(row),
    notify:
      row.notifyChannel === "text" || row.notifyChannel === "call" ? row.notifyChannel : "off",
  };
}

function codeCanBeEntered(row: Pick<ContactRow, "codeExpiresAt" | "wrongCodes" | "verifiedAt">) {
  return (
    !row.verifiedAt &&
    Boolean(row.codeExpiresAt && row.codeExpiresAt.getTime() >= Date.now()) &&
    row.wrongCodes < MAX_CODE_ATTEMPTS
  );
}

export async function ownerContactStatus(
  deps: OwnerContactDeps,
  userId: string,
): Promise<OwnerContactStatus> {
  return statusOf(deps, await deps.prisma.userOwnerContact.findUnique({ where: { userId } }));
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
  const credentials = await loadCredentials<typeof row.provider>(deps, row);
  return credentials && createOwnerContactProvider(row.provider, credentials, deps.fetch);
}

function newCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

const CODE_FIELDS = (code: string) => ({
  codeHash: credentialDigest(code),
  codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
  wrongCodes: 0,
});

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** `lares-` and 24 base32 characters: 120 random bits, so the name cannot be guessed. */
export function newNtfyTopic() {
  const bytes = randomBytes(15);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return `lares-${out}`;
}

/** An https origin, plus any path a server is mounted under, without a trailing slash. */
function ntfyServer(value: string | undefined) {
  const url = URL.parse(value || DEFAULT_NTFY_SERVER);
  if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new ClientError("BAD_REQUEST", "Enter the ntfy server as an https address.");
  }
  let path = url.pathname;
  while (path.endsWith("/")) path = path.slice(0, -1);
  return `${url.origin}${path}`;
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
  if (input.provider !== "twilio") {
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
  const code = newCode();
  const credentials = {
    accountSid: input.accountSid,
    authToken: input.authToken,
    fromNumber: input.fromNumber,
  };
  const provider = await createOwnerContactProvider(input.provider, credentials, deps.fetch);
  try {
    await provider.sendText(
      input.phoneNumber,
      `Verification code: ${code}`,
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
      ...CODE_FIELDS(code),
    };
    const saved = await tx.userOwnerContact.upsert({
      where: { userId: actor.userId },
      create: { userId: actor.userId, ...data, windowStartedAt: new Date(), sentInWindow: 1 },
      update: data,
    });
    if (existing) await tx.secret.deleteMany({ where: { id: existing.secretId } });
    return saved;
  });
  return statusOf(deps, row);
}

/**
 * Makes the owner a private ntfy topic, to subscribe to in the ntfy app. Nothing is sent yet:
 * the owner subscribes first, then asks for a test code with `sendOwnerContactCode`.
 */
export async function connectOwnerPush(
  deps: OwnerContactDeps,
  actor: Actor,
  input: { server?: string; token?: string },
): Promise<OwnerContactStatus> {
  const credentials: NtfyCredentials = {
    server: ntfyServer(input.server),
    topic: newNtfyTopic(),
    ...(input.token ? { token: input.token } : {}),
  };
  const stored = await deps.secretStore.put(JSON.stringify(credentials), context(actor));
  const row = await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "owner-contact", actor.userId);
    const existing = await tx.userOwnerContact.findUnique({ where: { userId: actor.userId } });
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
      provider: "ntfy",
      secretId: stored.id,
      phoneNumber: null,
      verifiedAt: null,
      notifyChannel: null,
      codeHash: null,
      codeExpiresAt: null,
      wrongCodes: 0,
    };
    const saved = await tx.userOwnerContact.upsert({
      where: { userId: actor.userId },
      create: { userId: actor.userId, ...data },
      update: data,
    });
    if (existing) await tx.secret.deleteMany({ where: { id: existing.secretId } });
    return saved;
  });
  return statusOf(deps, row);
}

/** Sends a new code to a connected, unverified contact, so the owner can prove they receive it. */
export async function sendOwnerContactCode(
  deps: OwnerContactDeps,
  userId: string,
): Promise<OwnerContactStatus> {
  const row = await deps.prisma.userOwnerContact.findUnique({ where: { userId } });
  if (!row) throw new ClientError("NOT_FOUND", "Connect a phone provider first.");
  if (row.verifiedAt) return statusOf(deps, row);
  const provider = await loadProvider(deps, row).catch(unavailable);
  if (!provider)
    throw new ClientError("BAD_REQUEST", "That provider is not set up. Connect again.");
  if (!(await reserveSend(deps.prisma, userId))) {
    throw new ClientError("TOO_MANY_REQUESTS", "Too many tests sent. Try again later.");
  }
  const code = newCode();
  try {
    await provider.sendText(
      row.phoneNumber ?? "",
      `Verification code: ${code}`,
      AbortSignal.timeout(SEND_TIMEOUT_MS),
    );
  } catch (error) {
    getLogger().warn("owner_contact.verification_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    throw new ClientError(
      "BAD_REQUEST",
      "The test could not be sent. Check the server address and try again.",
    );
  }
  return statusOf(
    deps,
    await deps.prisma.userOwnerContact.update({ where: { userId }, data: CODE_FIELDS(code) }),
  );
}

export async function verifyOwnerContact(
  deps: OwnerContactDeps,
  userId: string,
  code: string,
): Promise<OwnerContactStatus> {
  const result = await deps.prisma.$transaction(async (tx) => {
    await advisoryLock(tx, "owner-contact", userId);
    const row = await tx.userOwnerContact.findUnique({ where: { userId } });
    if (!row) throw new ClientError("NOT_FOUND", "Connect a phone provider first.");
    if (row.verifiedAt) return row;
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
    return verified;
  });
  if (!result) throw new ClientError("BAD_REQUEST", "That code is not right.");
  return statusOf(deps, result);
}

export async function setOwnerContactNotify(
  deps: OwnerContactDeps,
  userId: string,
  channel: OwnerContactChannel,
): Promise<OwnerContactStatus> {
  const row = await deps.prisma.userOwnerContact.findUnique({ where: { userId } });
  if (!row?.verifiedAt) throw new ClientError("BAD_REQUEST", "Verify your phone number first.");
  return statusOf(
    deps,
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
  return DISCONNECTED;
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
  input: { channel: OwnerContactChannel; message: string; from?: string; clickUrl?: string },
): Promise<{ ok: true } | { error: string }> {
  const message = plainLine(input.message);
  if (!message) return { error: "message is required" };
  if (input.channel !== "text" && input.channel !== "call") {
    return { error: "channel must be text or call" };
  }
  const row = await deps.prisma.userOwnerContact.findUnique({ where: { userId } });
  if (!row?.verifiedAt || !row.notifyChannel) return { error: NOT_ENABLED };
  const provider = await loadProvider(deps, row).catch(unavailable);
  if (!provider)
    return { error: "The owner's phone provider is not set up. Send a message instead." };
  if (!(await reserveSend(deps.prisma, userId))) {
    return {
      error: "You have contacted the owner's phone too often. Wait, or send a message instead.",
    };
  }
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  const options = { from: plainLine(input.from ?? "") || undefined, clickUrl: input.clickUrl };
  const to = row.phoneNumber ?? "";
  try {
    if (input.channel === "text") await provider.sendText(to, message, signal, options);
    else await provider.placeCall(to, message, signal, options);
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
  clickUrl?: string,
): Promise<void> {
  const row = await deps.prisma.userOwnerContact.findUnique({
    where: { userId },
    select: { notifyChannel: true },
  });
  if (row?.notifyChannel !== "text" && row?.notifyChannel !== "call") return;
  await contactOwner(deps, userId, {
    channel: row.notifyChannel,
    message: text,
    clickUrl,
  });
}
