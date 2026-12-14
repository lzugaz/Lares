import {
  checkKnowledgeFolder,
  KNOWLEDGE_LIMITS,
  KnowledgeFolderRefusal,
  knowledgeFoldersEnabled,
  knowledgeStatus,
} from "@lares/adapters";
import type { Actor, KnowledgeFolders } from "@lares/contracts";
import { ClientError } from "@lares/core";
import { runAsTenant } from "@lares/db";
import type { RouterDeps } from "../router.js";

/**
 * The folders a person lets their bots search. Every read and write is keyed by the actor's own
 * user id, and nothing is added unless the deployment turned folder search on.
 */
export function knowledgeFoldersService(deps: RouterDeps) {
  const { prisma } = deps;

  return {
    async list(actor: Actor): Promise<KnowledgeFolders> {
      if (!knowledgeFoldersEnabled()) return { enabled: false, folders: [] };
      const rows = await runAsTenant(actor, () =>
        prisma.userKnowledgeFolder.findMany({
          where: { userId: actor.userId },
          orderBy: { createdAt: "asc" },
        }),
      );
      const folders = await Promise.all(
        rows.map(async ({ id, path }) => ({ id, path, ...(await knowledgeStatus(path)) })),
      );
      return { enabled: true, folders };
    },

    async add(actor: Actor, chosen: string): Promise<void> {
      if (!knowledgeFoldersEnabled())
        throw new ClientError("BAD_REQUEST", "Folder search is not turned on for this server.");
      let path: string;
      try {
        path = await checkKnowledgeFolder(chosen);
      } catch (error) {
        if (error instanceof KnowledgeFolderRefusal)
          throw new ClientError("BAD_REQUEST", error.message);
        throw error;
      }
      await runAsTenant(actor, async () => {
        const count = await prisma.userKnowledgeFolder.count({ where: { userId: actor.userId } });
        if (count >= KNOWLEDGE_LIMITS.folders)
          throw new ClientError("BAD_REQUEST", "Remove a folder before adding another.");
        await prisma.userKnowledgeFolder.upsert({
          where: { userId_path: { userId: actor.userId, path } },
          create: { userId: actor.userId, path },
          update: {},
        });
      });
    },

    async remove(actor: Actor, id: string): Promise<void> {
      await runAsTenant(actor, () =>
        prisma.userKnowledgeFolder.deleteMany({ where: { id, userId: actor.userId } }),
      );
    },
  };
}
