import { ORPCError } from "@orpc/server";
import type { RouterDeps } from "../router.js";

type AdminDeps = Pick<RouterDeps, "prisma"> & { env: Pick<RouterDeps["env"], "adminEmails"> };

/** Accounts listed in LARES_ADMIN_EMAILS, once their email is verified. */
export async function isAdmin(deps: AdminDeps, userId: string): Promise<boolean> {
  const admins = deps.env.adminEmails ?? [];
  if (admins.length === 0) return false;
  const user = await deps.prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true },
  });
  return Boolean(user?.emailVerified && admins.includes(user.email.toLowerCase()));
}

/**
 * Whether the person answers for the whole server: an admin when it names any, otherwise its only
 * account, as on a desktop app's own server.
 */
export async function isServerOwner(deps: AdminDeps, userId: string): Promise<boolean> {
  if ((deps.env.adminEmails ?? []).length > 0) return isAdmin(deps, userId);
  const accounts = await deps.prisma.user.findMany({ select: { id: true }, take: 2 });
  return accounts.length === 1 && accounts[0]?.id === userId;
}

export async function requireAdmin(deps: AdminDeps, userId: string): Promise<void> {
  if (!(await isAdmin(deps, userId))) throw new ORPCError("FORBIDDEN", { message: "Admins only" });
}
