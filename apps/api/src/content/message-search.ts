import type { Actor, SearchHit } from "@lares/contracts";
import { GROUP_MEMBER_MIN } from "@lares/contracts";
import {
  BACKGROUND_RUN_TRIGGERS,
  escapeJsonSearchWildcards,
  extractLinksFromText,
  snippetAroundMatch,
} from "@lares/core";
import type { PrismaClient } from "@lares/db";
import {
  CHAT_SEARCH_TEXT,
  chatSearchText,
  contentEncryptionOf,
  INDEXED_MESSAGE,
  needsUnpairedScan,
  Prisma,
  storedMessageBlocks,
  UNINDEXED_MESSAGE,
} from "@lares/db";

/** Messages one request reads at most. Past it the page ends early and the next one carries on. */
const SCAN_LIMIT = 2000;
/** Rows read at once when each must be decrypted and checked. */
const ENCRYPTED_BATCH = 200;
/** Words of a query that must each appear. */
const MAX_TERMS = 8;

/** A delivery is the bot's prompt, hidden in chat; `kind` stays plaintext when encrypted. */
const NOT_DELIVERY = Prisma.sql`NOT (m.blocks @> ${JSON.stringify([{ kind: "delivery" }])}::jsonb)`;

/** Where a hit goes: a bot chat or a group. */
type Chat = { botId: string; botName: string } | { groupId: string; groupName: string };
/** The chats this member can open, as they see them, by thread. */
type Chats = Map<string, Chat>;

/** Ids of the groups that can be opened: not archived, and still holding enough bots. */
export async function openableGroupIdsOf(prisma: PrismaClient, spaceId: string) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT g.id FROM chat_groups g
    WHERE g."spaceId" = ${spaceId}
      AND g."archivedAt" IS NULL
      AND (
        SELECT COUNT(*) FROM chat_group_members gm
        INNER JOIN bots gb ON gb.id = gm."botId"
        WHERE gm."groupId" = g.id AND gb."archivedAt" IS NULL
      ) >= ${GROUP_MEMBER_MIN}
  `);
  return rows.map(({ id }) => id);
}

async function openableChats(
  prisma: PrismaClient,
  actor: Actor,
  groupIds: string[],
): Promise<Chats> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string; botId: string | null; groupId: string | null; name: string }>
  >(Prisma.sql`
    SELECT t.id, b.id AS "botId", NULL AS "groupId", b.name
    FROM threads t
    INNER JOIN bots b ON b.id = COALESCE(t."botId", t."memberBotId") AND b."spaceId" = t."spaceId"
    WHERE t."spaceId" = ${actor.spaceId} AND b."archivedAt" IS NULL
      -- The chat each member sees: a private bot's is their own, never the shared one.
      AND ((t."botId" IS NOT NULL AND b."conversationMode" = 'shared')
        OR (t."memberUserId" = ${actor.userId} AND b."conversationMode" = 'private'))
    UNION ALL
    SELECT t.id, NULL AS "botId", g.id AS "groupId", g.name
    FROM threads t
    INNER JOIN chat_groups g ON g.id = t."groupId" AND g."spaceId" = t."spaceId"
    WHERE t."spaceId" = ${actor.spaceId}
      AND g.id IN (${Prisma.join(groupIds.length ? groupIds : [null])})
  `);
  return new Map(
    rows.map((row) => [
      row.id,
      row.groupId
        ? { groupId: row.groupId, groupName: row.name }
        : { botId: row.botId!, botName: row.name },
    ]),
  );
}

/**
 * Where a search carries on: `tier` 0 holds messages with the words as typed, tier 1 those with
 * every word somewhere else; each runs newest first, after the message named here.
 */
interface Position {
  tier: 0 | 1;
  after?: { at: number; id: string };
}

export const SEARCH_START = "0";

function parseCursor(cursor: string): Position {
  const [tier, at, ...id] = cursor.split(":");
  const time = Number(at);
  return {
    tier: tier === "1" ? 1 : 0,
    after: id.length && Number.isSafeInteger(time) ? { at: time, id: id.join(":") } : undefined,
  };
}

const cursorOf = ({ tier, after }: Position) =>
  after ? `${tier}:${after.at}:${after.id}` : String(tier);

const fold = (text: string) => text.normalize("NFKC").toLowerCase();

/** Which messages could match: by the encrypted index where there are keys, else by their text. */
async function candidates(
  prisma: PrismaClient,
  spaceId: string,
  phrase: string,
  terms: string[],
  tier: 0 | 1,
): Promise<{ sql: Prisma.Sql; encrypted: boolean }> {
  const like = (value: string) =>
    Prisma.sql`${CHAT_SEARCH_TEXT} ILIKE ${`%${escapeJsonSearchWildcards(value)}%`}`;
  const text =
    tier === 0
      ? like(phrase)
      : Prisma.sql`${Prisma.join(terms.map(like), " AND ")} AND NOT ${like(phrase)}`;
  const encryption = contentEncryptionOf(prisma);
  const [prefixes, pairs] = encryption
    ? await Promise.all([
        encryption.messageSearchTokens(spaceId, phrase, "prefix"),
        encryption.messageSearchTokens(spaceId, phrase, "han-pair"),
      ])
    : [[], []];
  // No keys: nothing in the space was ever encrypted.
  if (!prefixes.length) return { sql: Prisma.sql`(${text})`, encrypted: false };
  const holds = (tokens: number[]) => Prisma.sql`m."searchTokens" @> ${tokens}::int[]`;
  const indexed = [...prefixes, ...pairs].filter((tokens) => tokens.length).map(holds);
  // Too short to be indexed, such as one character: every encrypted message has to be read.
  if (!indexed.length) indexed.push(INDEXED_MESSAGE);
  else if (needsUnpairedScan(phrase)) {
    const paired = (await encryption!.spacelessIndexTokens(spaceId)).map((token) => holds([token]));
    indexed.push(Prisma.sql`(${INDEXED_MESSAGE} AND NOT (${Prisma.join(paired, " OR ")}))`);
  }
  return {
    sql: Prisma.sql`(${Prisma.join([...indexed, Prisma.sql`(${UNINDEXED_MESSAGE} AND ${text})`], " OR ")})`,
    encrypted: true,
  };
}

interface Row {
  id: string;
  threadId: string;
  seq: number;
  blocks: Prisma.JsonValue;
  createdAt: Date;
}

function hitFor(row: Row, text: string, needle: string, chat: Chat): SearchHit {
  const url = extractLinksFromText(text).find((link) => fold(link).includes(needle));
  return {
    kind: url ? "link" : "message",
    ...chat,
    title: "groupId" in chat ? chat.groupName : chat.botName,
    snippet: snippetAroundMatch(text, needle).replace(/\s+/g, " "),
    messageId: row.id,
    seq: row.seq,
    createdAt: row.createdAt.toISOString(),
    ...(url ? { url } : {}),
  };
}

/**
 * A page of messages matching `query` in every chat the member can open. Messages with the words
 * as typed come first, then those with all of them, newest first within each.
 */
export async function searchMessages(
  prisma: PrismaClient,
  actor: Actor,
  query: string,
  {
    groupIds,
    cursor = SEARCH_START,
    limit,
    signal,
  }: { groupIds: string[]; cursor?: string; limit: number; signal?: AbortSignal },
): Promise<{ hits: SearchHit[]; nextCursor: string | null }> {
  signal?.throwIfAborted();
  const chats = await openableChats(prisma, actor, groupIds);
  if (!chats.size) return { hits: [], nextCursor: null };
  const phrase = query.trim();
  const terms = [...new Set(phrase.split(/\s+/))].slice(0, MAX_TERMS);
  const needle = fold(phrase);
  const needles = terms.map(fold);
  const threadIds = [...chats.keys()];
  const encryption = contentEncryptionOf(prisma);

  const hits: SearchHit[] = [];
  let position = parseCursor(cursor);
  let scanned = 0;
  for (;;) {
    signal?.throwIfAborted();
    const { tier, after } = position;
    const match = await candidates(prisma, actor.spaceId, phrase, terms, tier);
    const batch = match.encrypted ? ENCRYPTED_BATCH : limit + 1;
    const older = after
      ? Prisma.sql`AND (m."createdAt", m.id) < (TIMESTAMP 'epoch' + ${after.at}::bigint * INTERVAL '1 millisecond', ${after.id})`
      : Prisma.empty;
    const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT m.id, m."threadId", m.seq, m.blocks, m."createdAt" FROM messages m
      WHERE m."threadId" = ANY(${threadIds}::text[]) AND ${NOT_DELIVERY}
        AND NOT EXISTS (SELECT 1 FROM runs r
          WHERE r.id = m."runId" AND r.trigger = ANY(${[...BACKGROUND_RUN_TRIGGERS]}::text[]))
        ${older} AND ${match.sql}
      ORDER BY m."createdAt" DESC, m.id DESC LIMIT ${batch}`);
    signal?.throwIfAborted();
    const opened = (await encryption?.openRows("Message", rows)) ?? rows;
    for (const row of opened) {
      // The index only narrows: what matches is decided from the text the person can read.
      const text = chatSearchText(storedMessageBlocks(row) as unknown as Prisma.JsonValue);
      const folded = fold(text);
      const exact = folded.includes(needle);
      const found = tier === 0 ? exact : !exact && needles.every((term) => folded.includes(term));
      if (found) {
        // One past the page: it is the first of the next.
        if (hits.length === limit) return { hits, nextCursor: cursorOf(position) };
        const shown = exact ? needle : needles[0]!;
        hits.push(hitFor(row, text, shown, chats.get(row.threadId)!));
      }
      position = { tier, after: { at: row.createdAt.getTime(), id: row.id } };
    }
    scanned += rows.length;
    if (rows.length < batch) {
      if (tier === 1 || terms.length < 2) return { hits, nextCursor: null };
      position = { tier: 1 };
    }
    if (scanned >= SCAN_LIMIT) return { hits, nextCursor: cursorOf(position) };
  }
}
