import type { AdapterContext, SecretStore } from "@lares/adapter-kit";
import type { PrismaClient } from "@lares/db";
import type { ResolveHostname } from "../../network/network-address.js";

export const PUBLIC_RESOLVE: ResolveHostname = async () => [
  { address: "93.184.216.34", family: 4 },
];

export function accountContext(connectorId: string): AdapterContext {
  return {
    operationId: "test",
    traceId: "test",
    spaceId: "space",
    userId: "user",
    signal: new AbortController().signal,
    connectedConnections: [
      {
        id: "connection",
        connectorId,
        externalId: connectorId,
        displayName: "ada@example.com",
        providerRef: "secret",
      },
    ],
  };
}

/** One connected row whose secret holds `account`. */
export function accountDeps(account: object, allowPrivateEndpoint = false) {
  const prisma = {
    connection: { findFirst: async () => ({ id: "connection", secretId: "secret" }) },
    secret: { findFirst: async () => ({ id: "secret", ciphertext: "sealed" }) },
  } as unknown as PrismaClient;
  const secrets = { load: async () => JSON.stringify(account) } as unknown as SecretStore;
  return { prisma, secrets, allowPrivateEndpoint };
}
