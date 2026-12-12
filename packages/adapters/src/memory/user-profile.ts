import type { PrismaClient } from "@lares/db";
import { readUserProfile } from "@lares/db";
import { formatUserProfile } from "./user-profile.prompt.js";

/**
 * Whose profile a run may read and write: the member a private chat belongs to, or the person
 * who started a run in a Space with nobody else in it. In a shared chat every member reads what
 * the bot says, so a profile never goes there.
 */
export async function profileSubject(
  prisma: Pick<PrismaClient, "spaceMember">,
  run: { spaceId: string; userId: string },
  chat: { privateMemberUserId: string | null; ownerStartedRun: boolean },
): Promise<string | null> {
  if (chat.privateMemberUserId) return chat.privateMemberUserId;
  if (!chat.ownerStartedRun) return null;
  const members = await prisma.spaceMember.findMany({
    where: { spaceId: run.spaceId },
    select: { userId: true },
    take: 2,
  });
  return members.length === 1 && members[0]?.userId === run.userId ? run.userId : null;
}

/** The profile block for a turn, or undefined when the person has none or the chat is not theirs alone. */
export async function loadUserProfileBlock(
  prisma: PrismaClient,
  run: { spaceId: string; userId: string },
  chat: { privateMemberUserId: string | null; ownerStartedRun: boolean },
): Promise<string | undefined> {
  const userId = await profileSubject(prisma, run, chat);
  if (!userId) return undefined;
  const { content } = await readUserProfile(prisma, { spaceId: run.spaceId, userId });
  return formatUserProfile(content);
}
