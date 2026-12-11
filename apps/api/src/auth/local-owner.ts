import { CLIENT_IP_HEADER, ensureLocalOwner } from "@rakazo/auth";
import type { PrismaClient } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { AppEnv } from "../env.js";
import { isLocalClientIp } from "../http/client-ip.js";

type LocalOwnerEnv = Pick<AppEnv, "desktopStackToken" | "signupsEnabled" | "signupAllowlist">;

/**
 * Auth settings of a stack the desktop app runs on this computer: its one account is the owner's,
 * signed in by the app over loopback, so nobody else signs up. Other deployments are unchanged.
 */
export function localOwnerAuthEnv(env: LocalOwnerEnv) {
  const stackToken = env.desktopStackToken;
  if (!stackToken) {
    return { signupsEnabled: env.signupsEnabled, signupAllowlist: env.signupAllowlist };
  }
  return {
    signupsEnabled: "false" as const,
    signupAllowlist: "",
    localOwner: {
      stackToken,
      isLocalClient: (headers?: Headers) =>
        isLocalClientIp(headers?.get(CLIENT_IP_HEADER) ?? undefined),
    },
  };
}

/** The owner and their workspace exist before the app first opens; the sign-in makes them if not. */
export async function ensureStackOwner(
  env: Pick<AppEnv, "desktopStackToken">,
  prisma: PrismaClient,
) {
  if (env.desktopStackToken) {
    await bestEffort("ensure the local owner account", ensureLocalOwner(prisma));
  }
}
