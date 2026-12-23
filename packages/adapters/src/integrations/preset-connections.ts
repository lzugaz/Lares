import type { PrismaClient } from "@lares/db";
import { availableInSpace } from "@lares/db";

type PresetOwner = { spaceId: string; userId: string };

/**
 * The preset addresses this person has already added, and whether the bot can use each now: the
 * server answered its last check and is turned on for this bot.
 */
export async function addedPresetServers(
  prisma: PrismaClient,
  owner: PresetOwner,
  botId: string,
  urls: readonly string[],
): Promise<Map<string, "ready" | "unfinished">> {
  const servers = await prisma.mcpServer.findMany({
    where: { AND: [availableInSpace(owner), { endpoint: { in: [...urls] } }] },
    select: {
      endpoint: true,
      enabled: true,
      healthStatus: true,
      allBots: true,
      assignments: { where: { botId }, select: { botId: true } },
    },
  });
  const added = new Map<string, "ready" | "unfinished">();
  for (const server of servers) {
    const ready =
      server.enabled &&
      server.healthStatus === "ok" &&
      (server.allBots || server.assignments.length > 0);
    if (server.endpoint && added.get(server.endpoint) !== "ready")
      added.set(server.endpoint, ready ? "ready" : "unfinished");
  }
  return added;
}
