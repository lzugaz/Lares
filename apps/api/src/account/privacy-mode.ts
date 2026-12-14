import { servedLocally } from "@lares/adapters";
import { PrivacyModeError } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { privacyModeOn } from "@lares/db";

/** Refuses, for an account in privacy mode, a connection that would send its data elsewhere. */
export async function assertOnlineAllowed(
  prisma: Pick<PrismaClient, "user">,
  userId: string,
  what: string,
): Promise<void> {
  if (await privacyModeOn(prisma, userId)) throw new PrivacyModeError(what);
}

/** The same, for a server or service at `endpoint`, which stays allowed on this computer or network. */
export async function assertEndpointAllowed(
  prisma: Pick<PrismaClient, "user">,
  userId: string,
  endpoint: string | null | undefined,
  what: string,
): Promise<void> {
  if (endpoint && servedLocally({ provider: "", baseUrl: endpoint })) return;
  await assertOnlineAllowed(prisma, userId, what);
}
