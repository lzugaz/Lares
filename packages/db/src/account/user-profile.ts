import { ClientError } from "@lares/core";
import { runAsTenant } from "../database/row-security.js";
import { withTransactionRetry } from "../database/transaction-retry.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { Prisma } from "../generated/prisma/client.js";

/** What every bot may know about one person, in bytes: it rides along in each of their chats. */
export const USER_PROFILE_MAX_BYTES = 4096;

type ProfileOwner = { spaceId: string; userId: string };
type StoredProfile = { content: string; revision: number };

/** The person's profile: lasting facts about them, one per line, shared by all their bots. */
export async function readUserProfile(
  prisma: PrismaClient,
  owner: ProfileOwner,
): Promise<StoredProfile> {
  const row = await runAsTenant(owner, () =>
    prisma.userProfile.findUnique({ where: { userId: owner.userId } }),
  );
  return { content: row?.content ?? "", revision: row?.revision ?? 0 };
}

/**
 * Replaces the profile with what `edit` makes of the current one, atomically. The profile is
 * keyed by the person alone, so no caller can name another user's.
 */
export async function editUserProfile(
  prisma: PrismaClient,
  owner: ProfileOwner,
  edit: (current: StoredProfile) => string,
): Promise<StoredProfile> {
  return withTransactionRetry(() =>
    runAsTenant(owner, () =>
      prisma.$transaction(
        async (tx) => {
          const row = await tx.userProfile.findUnique({ where: { userId: owner.userId } });
          const current = { content: row?.content ?? "", revision: row?.revision ?? 0 };
          const content = edit(current);
          if (content === current.content) return current;
          if (!content.trim()) {
            await tx.userProfile.deleteMany({ where: { userId: owner.userId } });
            return { content: "", revision: 0 };
          }
          const saved = await tx.userProfile.upsert({
            where: { userId: owner.userId },
            create: { userId: owner.userId, content },
            update: { content, revision: current.revision + 1 },
          });
          return { content: saved.content, revision: saved.revision };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    ),
  );
}

/** Removes the person's profile and saved location. */
export async function clearUserProfile(prisma: PrismaClient, owner: ProfileOwner): Promise<void> {
  await editUserProfile(prisma, owner, () => "");
}

/** Whether a stale edit (made against an older revision) should be refused. */
export function assertProfileRevision(current: StoredProfile, expected: number): void {
  if (current.revision !== expected)
    throw new ClientError("CONFLICT", "This changed since you opened it. Reload and try again.");
}
