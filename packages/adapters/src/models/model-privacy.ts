import { PrivacyModeError } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { privacyModeOn } from "@lares/db";
import { servedLocally } from "./endpoints/openai-compatible-url.js";

/**
 * The one check every model a run, a judge or a background task would call goes through: with
 * privacy mode on, a model that is not served on this computer or network is refused.
 */
export async function assertModelAllowedInPrivacyMode(
  prisma: Pick<PrismaClient, "user">,
  userId: string,
  model: { provider: string; baseUrl?: string },
): Promise<void> {
  if (servedLocally(model)) return;
  if (await privacyModeOn(prisma, userId)) throw new PrivacyModeError("a model hosted online");
}
