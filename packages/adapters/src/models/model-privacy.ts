import type { SecretStore } from "@lares/adapter-kit";
import { PrivacyModeError } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import { privacyModeOn } from "@lares/db";
import { servedLocally } from "./endpoints/openai-compatible-url.js";
import type { MemberMainModel } from "./model-roles.js";
import { loadModelSecret } from "./model-selection.js";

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

/**
 * Whether the model the account runs by default is served locally, for the notice that offers
 * a local one. Without a connection of the account's own, the deployment's default model is it.
 */
export async function mainModelServedLocally(
  deps: { prisma: PrismaClient; secretStore: Pick<SecretStore, "load"> },
  userId: string,
  main: MemberMainModel | null,
  deploymentProvider: string,
): Promise<boolean> {
  if (!main) return servedLocally({ provider: deploymentProvider });
  if (!main.credential) return servedLocally({ provider: main.provider });
  const secret = await loadModelSecret(
    deps.prisma,
    deps.secretStore,
    userId,
    main.credential.secretId,
  );
  return servedLocally({
    provider: main.provider,
    baseUrl: secret?.kind === "openai_compatible" ? secret.baseUrl : undefined,
  });
}
