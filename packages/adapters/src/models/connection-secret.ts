import type { SecretStore } from "@lares/adapter-kit";
import type { PrismaClient } from "@lares/db";
import { getLogger } from "@lares/logging";
import { parseModelSecret } from "./model-secret.js";

export interface ConnectionSecretDeps {
  prisma: Pick<PrismaClient, "secret">;
  secretStore: Pick<SecretStore, "load">;
}

/** The API key of one of the member's connections; undefined once it is gone or unreadable. */
export async function loadConnectionApiKey(
  deps: ConnectionSecretDeps,
  userId: string,
  connection: { id: string; secretId: string },
) {
  const row = await deps.prisma.secret.findFirst({
    where: { id: connection.secretId, userId, spaceId: null },
  });
  if (!row) return undefined;
  const plaintext = await deps.secretStore.load(row.ciphertext, row.id);
  let secret: ReturnType<typeof parseModelSecret>;
  try {
    secret = parseModelSecret(plaintext);
  } catch {
    // A secret that decrypts but does not parse is as unusable as a removed connection.
    getLogger().warn("model.connection_secret_unreadable", { "connection.id": connection.id });
    return undefined;
  }
  return secret.kind === "api_key" ? secret : undefined;
}
