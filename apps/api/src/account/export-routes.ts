import type { SecretStore } from "@lares/adapter-kit";
import type { Auth } from "@lares/auth";
import type { Actor } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import type { Hono } from "hono";
import type { isTrustedOrigin } from "../auth/trusted-origins.js";
import { mountBotsExportRoute } from "../bots/bot-export.js";
import type { AccountExportStores } from "./account-export.js";
import { mountAccountExportRoute } from "./account-export.js";
import { mountAuditExportRoute } from "./audit-export.js";

/** The downloads: a whole account, an organization's audit log, and a Space's chosen bots. */
export function mountExportRoutes(
  app: Hono,
  deps: AccountExportStores & {
    prisma: PrismaClient;
    secrets: SecretStore;
    auth: Pick<
      Auth,
      | "readAccountExportToken"
      | "spendAccountExportToken"
      | "issueBotsExportToken"
      | "consumeBotsExportToken"
    >;
    sessionActor: (request: Request) => Promise<Actor | null>;
    env: Parameters<typeof isTrustedOrigin>[1];
  },
): void {
  mountAccountExportRoute(app, deps);
  mountAuditExportRoute(app, deps);
  mountBotsExportRoute(app, deps);
}
