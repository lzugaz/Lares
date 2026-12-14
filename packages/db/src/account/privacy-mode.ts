import type { PrismaClient } from "../generated/prisma/client.js";

/** Whether the account keeps its requests on this computer; an unknown account is not private. */
export async function privacyModeOn(
  prisma: Pick<PrismaClient, "user">,
  userId: string | null | undefined,
): Promise<boolean> {
  if (!userId) return false;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { privacyMode: true },
  });
  return user?.privacyMode === true;
}
