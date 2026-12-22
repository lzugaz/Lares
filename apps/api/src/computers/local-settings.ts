import { timingSafeEqual } from "node:crypto";
import type { RealtimeFanout } from "@lares/adapter-kit";
import { sandboxKindCapabilities } from "@lares/adapters";
import {
  LOCAL_ACTIVITY_PATH,
  LOCAL_COMPUTER_HOST_PATH,
  LOCAL_SETTINGS_TOKEN_HEADER,
} from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import { followRunActivity, runAsSystem } from "@lares/db";
import { bestEffort } from "@lares/logging";
import type { Hono } from "hono";
import { readBoundedBody } from "../http/http-body.js";

export function validLocalSettingsToken(
  expected: string | undefined,
  supplied: string | undefined,
): boolean {
  return Boolean(
    expected &&
      supplied &&
      /^[a-f0-9]{64}$/.test(expected) &&
      /^[a-f0-9]{64}$/.test(supplied) &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)),
  );
}

/** Native host choice uses a local OS capability, never an app account. */
export function mountLocalComputerHost(
  app: Hono,
  deps: {
    token?: string;
    sandboxProvider?: string;
    prisma: PrismaClient;
    realtime: RealtimeFanout;
  },
) {
  mountRunActivity(app, deps);
  const offersHostComputer = sandboxKindCapabilities(deps.sandboxProvider).offersHostComputer;
  // A choice saved under an earlier provider would hand new bots a computer nothing can run.
  if (!offersHostComputer) {
    void bestEffort(
      "clear a host computer choice this provider cannot offer",
      runAsSystem("clear an unavailable computer host choice", () =>
        deps.prisma.deploymentSettings.updateMany({
          where: { computerHost: "this-mac" },
          data: { computerHost: null },
        }),
      ),
    );
  }
  // Only the native main process holds this token. Public sessions never authorize this route.
  app.post(LOCAL_COMPUTER_HOST_PATH, async (c) => {
    c.header("cache-control", "no-store");
    if (!validLocalSettingsToken(deps.token, c.req.header(LOCAL_SETTINGS_TOKEN_HEADER))) {
      return c.json({ error: "Local settings are unavailable" }, 401);
    }
    if (!offersHostComputer) return c.json({ error: "Unavailable" }, 403);
    const body = await readBoundedBody(c.req.raw, 1024);
    if (body === null) return c.json({ error: "Request too large" }, 413);
    let computerHost: unknown;
    try {
      computerHost = JSON.parse(body).computerHost;
    } catch {
      /* invalid JSON */
    }
    if (computerHost !== "docker" && computerHost !== "this-mac") {
      return c.json({ error: "Invalid computer host" }, 400);
    }
    const selected = computerHost;
    await runAsSystem("locally authorized computer host choice", () =>
      deps.prisma.deploymentSettings.upsert({
        where: { id: "default" },
        create: { id: "default", computerHost: selected },
        update: { computerHost: selected },
      }),
    );
    return c.json({ ok: true });
  });
  // Old native clients must fail closed rather than select a profile implicitly.
  app.all("/api/desktop-settings/rpc/*", (c) => c.json({ error: "Unavailable" }, 403));
}

/** Only the app that runs this server holds the token. */
function mountRunActivity(
  app: Hono,
  { token, prisma, realtime }: { token?: string; prisma: PrismaClient; realtime: RealtimeFanout },
) {
  app.get(LOCAL_ACTIVITY_PATH, (c) => {
    if (!validLocalSettingsToken(token, c.req.header(LOCAL_SETTINGS_TOKEN_HEADER))) {
      return c.json({ error: "Local settings are unavailable" }, 401);
    }
    const stop = new AbortController();
    const signal = AbortSignal.any([stop.signal, c.req.raw.signal]);
    const activity = followRunActivity(prisma, realtime, signal);
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await activity.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(`data: ${next.value ? 1 : 0}\n\n`));
      },
      async cancel() {
        stop.abort();
        await activity.return(undefined);
      },
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  });
}
