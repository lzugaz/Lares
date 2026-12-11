import type { Actor } from "@lares/contracts";
import { AuditEventFilterSchema } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { auditLogAccess, auditLogScope, exportAuditEvents, recordAuditEvent } from "@lares/db";
import type { Hono } from "hono";
import type { isTrustedOrigin } from "../auth/trusted-origins.js";
import { cookieAuthenticated, crossSiteCookieGet } from "../http/rpc-route.js";

/**
 * `GET /api/audit-events/export`: the organization's audit log as JSON Lines, newest first. A
 * member who is not an owner or admin gets only their own events.
 */
export function mountAuditExportRoute(
  app: Hono,
  deps: {
    prisma: PrismaClient;
    sessionActor: (request: Request) => Promise<Actor | null>;
    env: Parameters<typeof isTrustedOrigin>[1];
  },
): void {
  app.get("/api/audit-events/export", async (c) => {
    const headers = { "cache-control": "no-store" };
    // A page on another site can start this download with the browser's cookies, which would
    // record an export, so it is refused before the session is read. Requiring `x-lares-space-id`
    // also blocks plain-HTTP LAN navigations where browsers omit Fetch Metadata headers.
    // compat-shim(after v0.23.0): the old space header name still counts.
    if (
      crossSiteCookieGet(c.req.raw, deps.env) ||
      (cookieAuthenticated(c.req.raw) &&
        !(
          c.req.raw.headers.get("x-lares-space-id") ?? c.req.raw.headers.get("x-rakazo-space-id")
        )?.trim())
    ) {
      return c.text("Forbidden", 403, headers);
    }
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.text("Unauthorized", 401, headers);
    const access = await auditLogAccess(deps.prisma, actor);
    if (!access) return c.text("Forbidden", 403, headers);
    const parsed = AuditEventFilterSchema.safeParse(c.req.query());
    if (!parsed.success) return c.text("Invalid filter", 400, headers);
    const filter = auditLogScope(access, parsed.data);
    await recordAuditEvent({
      action: "audit_log.exported",
      actor: { type: "user", id: actor.userId },
      organizationId: access.organizationId,
      metadata: filter,
    });
    const lines = exportAuditEvents(deps.prisma, access.organizationId, filter);
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await lines.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      },
      async cancel() {
        await lines.return(undefined);
      },
    });
    return new Response(body, {
      headers: {
        ...headers,
        "content-type": "application/x-ndjson",
        "content-disposition": `attachment; filename="lares-audit-log-${new Date().toISOString().slice(0, 10)}.jsonl"`,
      },
    });
  });
}
