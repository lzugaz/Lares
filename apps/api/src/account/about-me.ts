import { MemoryRevisionConflictError } from "@lares/adapter-kit";
import type { AboutMe, Actor } from "@lares/contracts";
import { aboutMeEntries, MEMORY_ARCHIVE_PATH, withAboutMeEntry } from "@lares/contracts";
import { ClientError } from "@lares/core";
import {
  assertProfileRevision,
  clearUserProfile,
  editUserProfile,
  IsolationError,
  readUserProfile,
  runAsTenant,
  USER_PROFILE_MAX_BYTES,
} from "@lares/db";
import type { RouterDeps } from "../router.js";

type EditInput = { documentId?: string; revision: number; line: number; content: string | null };

/**
 * What bots remember about the signed-in person. Every read and write is keyed by the actor's own
 * user id, never by an id the caller names, so another member's memory is unreachable here.
 */
export function aboutMeService(deps: RouterDeps) {
  const { prisma } = deps;

  /** The Spaces the person belongs to, their current one first. */
  async function ownSpaces(actor: Actor) {
    const rows = await prisma.spaceMember.findMany({
      where: { userId: actor.userId },
      select: { spaceId: true, space: { select: { name: true } } },
    });
    return rows
      .map((row) => ({ spaceId: row.spaceId, name: row.space.name }))
      .sort((a, b) => Number(b.spaceId === actor.spaceId) - Number(a.spaceId === actor.spaceId));
  }

  const memoryContext = (spaceId: string, userId: string) => ({
    operationId: "about-me",
    traceId: "about-me",
    spaceId,
    userId,
    signal: new AbortController().signal,
  });

  return {
    async read(actor: Actor): Promise<AboutMe> {
      const { userId } = actor;
      const [user, profile, spaces] = await Promise.all([
        prisma.user.findUnique({ where: { id: userId }, select: { location: true } }),
        readUserProfile(prisma, actor),
        ownSpaces(actor),
      ]);
      const bots: AboutMe["bots"] = [];
      for (const space of spaces) {
        const documents = await runAsTenant({ spaceId: space.spaceId, userId }, () =>
          prisma.memberMemoryDocument.findMany({
            where: { spaceId: space.spaceId, memberUserId: userId },
            include: { bot: { select: { id: true, name: true } } },
          }),
        );
        const byBot = new Map<string, AboutMe["bots"][number]>();
        for (const doc of documents) {
          const entries = aboutMeEntries(doc.content);
          if (!entries.length) continue;
          const bot = byBot.get(doc.botId) ?? {
            spaceId: space.spaceId,
            spaceName: space.name,
            botId: doc.botId,
            botName: doc.bot.name,
            documents: [],
          };
          bot.documents.push({
            id: doc.id,
            revision: doc.revision,
            archived: doc.path === MEMORY_ARCHIVE_PATH,
            entries,
          });
          byBot.set(doc.botId, bot);
        }
        for (const bot of [...byBot.values()].sort((a, b) => a.botName.localeCompare(b.botName))) {
          bot.documents.sort((a, b) => Number(a.archived) - Number(b.archived));
          bots.push(bot);
        }
      }
      return {
        location: user?.location ?? null,
        profile: { revision: profile.revision, entries: aboutMeEntries(profile.content) },
        bots,
      };
    },

    async edit(actor: Actor, input: EditInput): Promise<void> {
      const { userId } = actor;
      if (!input.documentId) {
        await editUserProfile(prisma, actor, (current) => {
          assertProfileRevision(current, input.revision);
          const next = withAboutMeEntry(current.content, input.line, input.content);
          if (next === null) throw new ClientError("NOT_FOUND", "That entry is gone.");
          if (
            Buffer.byteLength(next) > USER_PROFILE_MAX_BYTES &&
            Buffer.byteLength(next) > Buffer.byteLength(current.content)
          )
            throw new ClientError("BAD_REQUEST", "That is too long to save.");
          return next;
        });
        return;
      }
      for (const space of await ownSpaces(actor)) {
        const tenant = { spaceId: space.spaceId, userId };
        const doc = await runAsTenant(tenant, () =>
          prisma.memberMemoryDocument.findFirst({
            where: { id: input.documentId, spaceId: space.spaceId, memberUserId: userId },
          }),
        );
        if (!doc) continue;
        const next = withAboutMeEntry(doc.content, input.line, input.content);
        if (next === null) throw new ClientError("NOT_FOUND", "That entry is gone.");
        await runAsTenant(tenant, () =>
          deps.memory.commit(
            {
              scope: "member",
              botId: doc.botId,
              memberUserId: userId,
              path: doc.path,
              content: next,
              expectedRevision: input.revision,
            },
            { ...memoryContext(space.spaceId, userId), manualEdit: true },
          ),
        ).catch((error: unknown) => {
          if (error instanceof MemoryRevisionConflictError)
            throw new ClientError(
              "CONFLICT",
              "This changed since you opened it. Reload and try again.",
            );
          throw error;
        });
        return;
      }
      throw new IsolationError();
    },

    async forgetAll(actor: Actor): Promise<void> {
      const { userId } = actor;
      await clearUserProfile(prisma, actor);
      await prisma.user.update({ where: { id: userId }, data: { location: null } });
      for (const space of await ownSpaces(actor))
        await runAsTenant({ spaceId: space.spaceId, userId }, () =>
          // Revisions go with their documents, so no earlier wording survives.
          prisma.memberMemoryDocument.deleteMany({
            where: { spaceId: space.spaceId, memberUserId: userId },
          }),
        );
    },
  };
}
