import { randomUUID } from "node:crypto";
import { isMessagingEmail } from "@rakazo/core";
import { isLocalOwnerKey, LOCAL_OWNER_KEY_HEADER } from "@rakazo/core/node/local-owner";
import type { PrismaClient } from "@rakazo/db";
import { bootstrapUserSpace, isUniqueViolation, runAsSystem } from "@rakazo/db";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";

/** Not a mailbox: `.invalid` never resolves, so nothing can be sent to or claimed through it. */
const LOCAL_OWNER_EMAIL = "owner@local.invalid";
const LOCAL_OWNER_USER_AGENT = "Lares local owner";

export interface LocalOwnerOptions {
  /** The stack token this server was started with; the owner key is derived from it. */
  stackToken: string;
  /** Whether the request came from this computer, judged by the API from the socket peer. */
  isLocalClient: (headers: Headers | undefined) => boolean;
}

type OwnerDb = Pick<PrismaClient, "user" | "spaceMember" | "deploymentSettings" | "session"> &
  Parameters<typeof bootstrapUserSpace>[0];

/**
 * The one person this stack belongs to. An account made before local mode existed is kept (the
 * oldest real one), so an upgrade never hides someone's data; otherwise a placeholder account with
 * no email and no password is created. Idempotent and safe to run concurrently.
 */
export async function ensureLocalOwner(prisma: OwnerDb): Promise<{ id: string; name: string }> {
  return runAsSystem("ensure the local owner account", async () => {
    const select = { id: true, name: true, deactivatedAt: true } as const;
    const find = async () => {
      const placeholder = await prisma.user.findUnique({
        where: { email: LOCAL_OWNER_EMAIL },
        select,
      });
      if (placeholder) return placeholder;
      const candidates = await prisma.user.findMany({
        where: { deactivatedAt: null },
        orderBy: { createdAt: "asc" },
        select: { ...select, email: true },
      });
      return candidates.find((user) => !isMessagingEmail(user.email)) ?? null;
    };
    let owner = await find();
    if (!owner) {
      try {
        owner = await prisma.user.create({
          data: { id: randomUUID(), name: "Owner", email: LOCAL_OWNER_EMAIL, emailVerified: true },
          select,
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        owner = await find();
      }
    }
    if (!owner) throw new Error("The local owner account could not be created");
    if (!(await prisma.spaceMember.findFirst({ where: { userId: owner.id } }))) {
      await bootstrapUserSpace(prisma, owner);
    }
    // First-account setup is for a server somebody else reaches; this one is already claimed.
    await prisma.deploymentSettings.updateMany({
      where: { id: "default", firstAccountCreatedAt: null },
      data: { firstAccountCreatedAt: new Date() },
    });
    return { id: owner.id, name: owner.name };
  });
}

const refused = () =>
  new APIError("FORBIDDEN", {
    message: "Local sign-in is unavailable.",
    code: "LOCAL_OWNER_UNAVAILABLE",
  });

/**
 * Passwordless sign-in for the owner of a desktop "This computer" stack. The desktop app's main
 * process proves it holds the key derived from the stack token (a file only this user can read),
 * from this computer, and gets an ordinary session cookie. Every refusal looks the same.
 */
export function localOwner(prisma: PrismaClient, options: LocalOwnerOptions): BetterAuthPlugin {
  return {
    id: "local-owner",
    endpoints: {
      signInLocalOwner: createAuthEndpoint(
        "/local-owner/sign-in",
        { method: "POST" },
        async (ctx) => {
          ctx.setHeader("cache-control", "no-store");
          const key = ctx.headers?.get(LOCAL_OWNER_KEY_HEADER);
          if (!isLocalOwnerKey(options.stackToken, key) || !options.isLocalClient(ctx.headers)) {
            throw refused();
          }
          // A page in a browser holds no key, but an origin it is not allowed from stays refused.
          const origin = ctx.headers?.get("origin")?.trim();
          if (origin && !(await ctx.context.isTrustedOrigin(origin))) throw refused();

          const owner = await ensureLocalOwner(prisma);
          const user = await runAsSystem("read the local owner", () =>
            prisma.user.findUniqueOrThrow({
              where: { id: owner.id },
              select: {
                id: true,
                email: true,
                name: true,
                emailVerified: true,
                image: true,
                createdAt: true,
                updatedAt: true,
              },
            }),
          );
          await runAsSystem("drop expired local owner sessions", () =>
            prisma.session.deleteMany({
              where: {
                userId: user.id,
                userAgent: LOCAL_OWNER_USER_AGENT,
                expiresAt: { lt: new Date() },
              },
            }),
          );
          const session = await ctx.context.internalAdapter.createSession(user.id, false, {
            userAgent: LOCAL_OWNER_USER_AGENT,
          });
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true });
        },
      ),
    },
  };
}
