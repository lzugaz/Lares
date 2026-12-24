import { sliceWellFormed } from "@lares/core";
import type { SearchObject } from "imapflow";
import { AccountError } from "../../../integrations/accounts/account-connector.js";
import type { ImapClient } from "./mail-session.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
/** A message is read up to this size, so one huge attachment cannot fill memory. */
const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 30_000;
const SPECIAL_USE = {
  archive: ["\\Archive", "\\All"],
  trash: ["\\Trash"],
  drafts: ["\\Drafts"],
  sent: ["\\Sent"],
} as const;
type SpecialFolder = keyof typeof SPECIAL_USE;

export function text(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function folderOf(args: Record<string, unknown>): string {
  return text(args, "folder") ?? "INBOX";
}

function uidOf(args: Record<string, unknown>): string {
  const uid = Number(args.uid);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new AccountError("uid must be a message id.");
  return String(uid);
}

function dateOf(args: Record<string, unknown>, key: string): Date | undefined {
  const value = text(args, key);
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new AccountError(`${key} must be an ISO date.`);
  return date;
}

async function inFolder<T>(client: ImapClient, folder: string, run: () => Promise<T>) {
  const lock = await client.getMailboxLock(folder);
  try {
    return await run();
  } finally {
    lock.release();
  }
}

type Envelope = {
  from?: { name?: string; address?: string }[];
  to?: { name?: string; address?: string }[];
  subject?: string;
  date?: Date;
};

function addresses(list: Envelope["from"]): string {
  return (list ?? [])
    .map(({ name, address }) => (name ? `${name} <${address ?? ""}>` : (address ?? "")))
    .join(", ");
}

export async function searchMail(client: ImapClient, args: Record<string, unknown>) {
  const folder = folderOf(args);
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(args.limit)) || DEFAULT_LIMIT));
  const query: SearchObject = {};
  const words = text(args, "query");
  if (words) query.text = words;
  // IMAP matches the whole text, so several senders in one value would never match any of them.
  const senders = (text(args, "from") ?? "")
    .split(/[,;\n]|\s+or\s+/i)
    .map((sender) => sender.trim().replace(/^from:/i, ""))
    .filter(Boolean);
  if (senders.length === 1) query.from = senders[0];
  else if (senders.length > 1) query.or = senders.map((from) => ({ from }));
  const subject = text(args, "subject");
  if (subject) query.subject = subject;
  const since = dateOf(args, "since");
  if (since) query.since = since;
  const before = dateOf(args, "before");
  if (before) query.before = before;
  if (args.unread === true) query.seen = false;
  if (Object.keys(query).length === 0) query.all = true;
  return inFolder(client, folder, async () => {
    const found = (await client.search(query, { uid: true })) || [];
    const newest = found.sort((a, b) => a - b).slice(-limit);
    const rows = newest.length
      ? await client.fetchAll(newest, { uid: true, envelope: true, flags: true }, { uid: true })
      : [];
    return {
      folder,
      total: found.length,
      messages: rows
        .sort((a, b) => b.uid - a.uid)
        .map((row) => ({
          uid: row.uid,
          from: addresses(row.envelope?.from),
          to: addresses(row.envelope?.to),
          subject: row.envelope?.subject ?? "",
          date: row.envelope?.date ? new Date(row.envelope.date).toISOString() : undefined,
          unread: !row.flags?.has("\\Seen"),
        })),
    };
  });
}

export async function listFolders(client: ImapClient) {
  return { folders: (await client.list()).map(({ path }) => path) };
}

export async function readMail(client: ImapClient, args: Record<string, unknown>) {
  const folder = folderOf(args);
  const uid = uidOf(args);
  const source = await inFolder(client, folder, async () => {
    const found = await client.fetchOne(
      uid,
      { source: { maxLength: MAX_SOURCE_BYTES } },
      { uid: true },
    );
    return found ? found.source : undefined;
  });
  if (!source) throw new AccountError(`No message ${uid} in ${folder}.`);
  const { default: PostalMime } = await import("postal-mime");
  const email = await PostalMime.parse(source);
  const body = email.text ?? htmlText(email.html ?? "");
  const list = (value: { name?: string; address?: string }[] | undefined) => addresses(value);
  return {
    folder,
    uid: Number(uid),
    message_id: email.messageId,
    from: list(email.from ? [email.from] : []),
    to: list(email.to),
    cc: list(email.cc),
    subject: email.subject ?? "",
    date: email.date,
    body: sliceWellFormed(body, MAX_TEXT_CHARS),
    truncated: body.length > MAX_TEXT_CHARS || source.length >= MAX_SOURCE_BYTES,
    attachments: email.attachments.map(({ filename, mimeType }) => ({ filename, mimeType })),
  };
}

/** Enough of an HTML-only message to read it; nothing is rendered or fetched. */
function htmlText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export async function specialFolder(
  client: ImapClient,
  kind: SpecialFolder,
): Promise<string | undefined> {
  const folders = await client.list();
  for (const use of SPECIAL_USE[kind]) {
    const match = folders.find((folder) => folder.specialUse === use);
    if (match) return match.path;
  }
  return folders.find((folder) => folder.name.toLowerCase() === kind)?.path;
}

export async function moveMail(client: ImapClient, args: Record<string, unknown>) {
  const folder = folderOf(args);
  const uid = uidOf(args);
  const to = text(args, "to");
  if (!to) throw new AccountError("Say where to move it.");
  const key = to.toLowerCase();
  const target =
    key === "inbox"
      ? "INBOX"
      : key === "archive" || key === "trash"
        ? await specialFolder(client, key)
        : to;
  if (!target) throw new AccountError(`This mailbox has no ${key} folder.`);
  const moved = await inFolder(client, folder, () =>
    client.messageMove(uid, target, { uid: true }),
  );
  if (!moved) throw new AccountError(`No message ${uid} in ${folder}.`);
  return { moved: true, from: folder, to: target };
}

export async function markMail(client: ImapClient, args: Record<string, unknown>) {
  const folder = folderOf(args);
  const uid = uidOf(args);
  const read = args.read === true;
  const done = await inFolder(client, folder, () =>
    read
      ? client.messageFlagsAdd(uid, ["\\Seen"], { uid: true })
      : client.messageFlagsRemove(uid, ["\\Seen"], { uid: true }),
  );
  if (!done) throw new AccountError(`No message ${uid} in ${folder}.`);
  return { folder, uid: Number(uid), read };
}
