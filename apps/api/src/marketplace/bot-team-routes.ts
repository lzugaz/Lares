import { archiveBot, stopCancelledGroupRuns } from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import { assertCanChangeBot } from "@lares/db";
import { ORPCError } from "@orpc/server";
import { managedAppCatalog } from "../account/onboarding.js";
import type { RouterContext } from "../routes/context.js";
import { computerContext } from "../routes/shared.js";
import { botTeamDigest, MarketplaceUnavailableError } from "./marketplace-source.js";
import { installTeam } from "./team-install.js";
import { installedTeamGroups, teamInstallBots } from "./team-records.js";

export function botTeamRoutes(ctx: RouterContext) {
  const { deps, repos, groupRepos, agentImportServices, marketplace, authed } = ctx;

  async function removeTeam(actor: Actor, teamId: string) {
    const install = await teamInstallBots(deps.prisma, actor, teamId);
    if (!install) throw new ORPCError("NOT_FOUND", { message: "That team is not installed." });
    const bots = await Promise.all(
      install.botIds.map((botId) => repos.getBot(actor, botId, { includeArchived: true })),
    );
    // Every bot is checked before anything is archived.
    for (const bot of bots) await assertCanChangeBot(deps.prisma, actor, bot);
    // The person may already have deleted the group chat and kept its bots.
    const group = await deps.prisma.chatGroup.findFirst({
      where: { id: install.groupId, spaceId: actor.spaceId },
      select: { id: true },
    });
    if (group) {
      const archived = await groupRepos.archiveGroup(actor, group.id);
      await stopCancelledGroupRuns(deps, actor, archived);
    }
    for (const bot of bots) {
      if (bot.archivedAt) continue;
      await archiveBot(
        {
          prisma: deps.prisma,
          sandbox: deps.sandbox,
          home: deps.home,
          jobs: deps.jobs,
          events: deps.events,
          artifacts: deps.artifacts,
          dataDir: deps.dataDir,
        },
        bot,
        computerContext(actor, bot.id, "archive"),
        { actor },
      );
    }
  }

  return {
    botTeams: {
      list: authed.botTeams.list.handler(async ({ context }) => {
        const index = await marketplace.index().catch((error: unknown) => {
          if (error instanceof MarketplaceUnavailableError) return null;
          throw error;
        });
        if (!index) return { teams: [], unavailable: true };
        const installed = await installedTeamGroups(
          deps.prisma,
          context.actor,
          index.teams.map((team) => team.id),
        );
        return {
          teams: index.teams.map((team) => ({ ...team, groupId: installed.get(team.id) ?? null })),
          unavailable: false,
        };
      }),
      get: authed.botTeams.get.handler(async ({ context, input }) => {
        const team = await marketplace.team(input.teamId);
        const installed = await installedTeamGroups(deps.prisma, context.actor, [team.id]);
        return { team, digest: botTeamDigest(team), groupId: installed.get(team.id) ?? null };
      }),
      install: authed.botTeams.install.handler(async ({ context, input }) =>
        installTeam(
          {
            imports: agentImportServices,
            createBot: repos.createBot,
            source: marketplace,
            appCatalog: () => managedAppCatalog(deps.connectors, context.actor, "botTeams.install"),
          },
          context.actor,
          input,
        ),
      ),
      remove: authed.botTeams.remove.handler(async ({ context, input }) => {
        await removeTeam(context.actor, input.teamId);
        return { ok: true as const };
      }),
    },
  };
}
