import { randomBytes } from "node:crypto";
import type {
  AgentHomeStore,
  JobPublisher,
  MessagingSurface,
  NotificationProvider,
  ProductAnalytics,
  RealtimeFanout,
  SandboxProvider,
  SecretStore,
} from "@lares/adapter-kit";
import { resolveMeetingSigningKey } from "@lares/core/node/secrets-guard";
import { isVitestRuntime } from "@lares/core/node/test-runtime";
import type { PrismaClient, ThreadEvents } from "@lares/db";
import {
  createThreadEvents,
  describeRowSecurity,
  installAuditEventStore,
  installSecurityEventStore,
  observeThreadChanges,
  privacyModeOn,
  pushSessionExpiresAt,
  rowSecurityWarning,
  timeZoneWarning,
  verifyContentKeys,
} from "@lares/db";
import { bestEffort, getLogger } from "@lares/logging";
import type { Experiments } from "../analytics/experiments.js";
import { addExperimentTags, createExperiments } from "../analytics/experiments.js";
import { createProductAnalytics, withoutPrivateAccounts } from "../analytics/product-analytics.js";
import type { ApnsVoipConfig } from "../calls/apns-voip.js";
import { createApnsActivityProvider, createApnsVoipProvider } from "../calls/apns-voip-config.js";
import { meetingCalendarScope } from "../meetings/calendar/calendar-notifications.js";
import { MeetingCalendarService } from "../meetings/calendar/calendar-service.js";
import { configuredMeetingMedia } from "../meetings/meeting-media-grant.js";
import {
  configuredMeetingProviders,
  configuredMeetingSpaces,
} from "../meetings/meeting-provider.js";
import { MeetingService } from "../meetings/meeting-service.js";
import { ChatSdkMessagingSurface } from "../messaging/chat-sdk-surface.js";
import type { DeploymentMessagingProviderCodec } from "../messaging/deployment-messaging-settings.js";
import {
  DeploymentMessagingSettings,
  registeredDeploymentMessagingCodecs,
} from "../messaging/deployment-messaging-settings.js";
import { DeploymentMessagingSurface } from "../messaging/deployment-messaging-surface.js";
import { InstalledMessagingSurface } from "../messaging/installed-messaging-surface.js";
import { installedMessaging } from "../messaging/messaging-composition.js";
import type { MessagingEnvironmentValues } from "../messaging/messaging-platforms.js";
import {
  isMessagingSurfaceEnabled,
  messagingPlatformsFromEnv,
} from "../messaging/messaging-platforms.js";
import { TelegramBots } from "../messaging/telegram-bots/telegram-bots.js";
import { ExpoPushProvider } from "../notifications/expo-push.js";
import { PrismaPushTokenStore } from "../notifications/push-token-store.js";
import { telegramOwnBot } from "../providers/messaging/telegram/telegram-messaging.js";
import { WorkActivities } from "../runs/lifecycle/work-activity.js";
import { createRunSecretWriter } from "../secrets/run-secret.js";
import { withSecretWriteAhead } from "../secrets/secret-cleanup.js";
import { withSecretPersistence } from "../secrets/secret-persistence.js";
import { createSecretStore } from "../secrets/secret-store-factory.js";

/** Where a local development stack serves the web client. */
const DEFAULT_WEB_ORIGIN = "http://127.0.0.1:5173";

/**
 * An origin used to build absolute links, or the fallback when unset. Trailing slashes are
 * dropped so `${webOrigin}/path` cannot produce `https://host//path`; providers reject a
 * double-slash redirect URI as a mismatch against the one registered with them.
 */
export function absoluteHttpOrigin(value: string | undefined, fallback: string, name: string) {
  const configured = value?.trim() || fallback;
  // A loop rather than a trailing-slash regex, which backtracks on a long run of slashes.
  let end = configured.length;
  while (end > 0 && configured[end - 1] === "/") end -= 1;
  const origin = configured.slice(0, end);
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
  } catch {
    throw new Error(`${name} must be an absolute http(s) URL`);
  }
  return origin;
}

/** The web client's origin, read the same way in the API and the worker. */
export function webOriginFromEnv(source: Record<string, string | undefined>) {
  return absoluteHttpOrigin(source.WEB_ORIGIN, DEFAULT_WEB_ORIGIN, "WEB_ORIGIN");
}

/** A secret store that has finished starting; a remote store that is down starts degraded. */
export async function startSecretStore(
  encryptionKey: string,
  source: NodeJS.ProcessEnv,
  realtime?: RealtimeFanout,
): Promise<SecretStore> {
  const store = createSecretStore(encryptionKey, source, realtime);
  await store.start();
  return store;
}

export type ServerFoundation = {
  prisma: PrismaClient;
  realtime: RealtimeFanout;
  secrets: SecretStore;
  analytics: ProductAnalytics | undefined;
  experiments: Experiments;
  events: ThreadEvents;
  /** The queue built from this client; a secret written or dropped before then gets no backup. */
  useJobs: (jobs: JobPublisher) => void;
  /** Push delivery built later; thread changes before then update no live status cards. */
  useWorkActivities: (workActivities: WorkActivities | undefined) => void;
};

/**
 * The database, secrets and events every server process builds first, in the same order: the API
 * and the worker differ only in the client and fanout they pass in.
 */
export async function startServerFoundation(input: {
  prisma: PrismaClient;
  realtime: RealtimeFanout;
  encryptionKey: string;
  runningExperiments: string | undefined;
}): Promise<ServerFoundation> {
  const logger = getLogger();
  let prisma = input.prisma;
  const rowSecurity = rowSecurityWarning(await describeRowSecurity(prisma));
  if (rowSecurity) logger.warn(rowSecurity);
  const timeZone = await bestEffort("database time zone check", timeZoneWarning(prisma));
  if (timeZone) logger.warn(timeZone);
  let workActivities: WorkActivities | undefined;
  // Every thread change this process commits also updates its users' live status cards.
  const realtime = observeThreadChanges(input.realtime, (threadId) =>
    workActivities?.threadChanged(threadId),
  );
  let secretCleanupJobs: JobPublisher | undefined;
  const secrets = withSecretWriteAhead(
    await startSecretStore(input.encryptionKey, process.env, realtime),
    () => secretCleanupJobs,
  );
  if (secrets.describe().capabilities.degraded)
    logger.warn("Secret storage degraded; encrypted credentials remain available");
  prisma = withSecretPersistence(prisma, secrets, () => secretCleanupJobs);
  installSecurityEventStore(prisma);
  installAuditEventStore(prisma);
  const unreadableMasterKeys = await verifyContentKeys(prisma);
  if (unreadableMasterKeys.length)
    logger.error("Stored space keys need master keys that are not configured", undefined, {
      masterKeyIds: unreadableMasterKeys,
    });
  const experiments = createExperiments(input.runningExperiments);
  const analytics = withoutPrivateAccounts(
    addExperimentTags(createProductAnalytics(), experiments),
    (userId) => privacyModeOn(prisma, userId),
  );
  const events = createThreadEvents(prisma, realtime, {
    analytics,
    runSecretWriter: createRunSecretWriter(secrets),
  });
  return {
    prisma,
    realtime,
    secrets,
    analytics,
    experiments,
    events,
    useJobs: (jobs) => {
      secretCleanupJobs = jobs;
    },
    useWorkActivities: (next) => {
      workActivities = next;
    },
  };
}

/** Phone push, VoIP calls and live status cards, built alike in the API and the worker. */
export async function createPushDelivery(input: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  encryptionKey: string;
  expoAccessToken: string | undefined;
  apnsVoip: ApnsVoipConfig | undefined;
  /** Test-only stand-in; no push provider is built beside it. */
  notifications?: NotificationProvider;
}) {
  const { prisma, encryptionKey, apnsVoip } = input;
  const pushTokens = new PrismaPushTokenStore(prisma, encryptionKey);
  const notifications =
    input.notifications ??
    new ExpoPushProvider(pushTokens, {
      sessionExpiresAt: (sessionId) => pushSessionExpiresAt(prisma, sessionId),
      notificationSounds: async (userId) =>
        (
          await prisma.user.findUnique({
            where: { id: userId },
            select: { notificationSounds: true },
          })
        )?.notificationSounds === true,
      withheld: (userId) => privacyModeOn(prisma, userId),
      jobs: input.jobs,
      accessToken: input.expoAccessToken,
      voip: await createApnsVoipProvider(apnsVoip),
    });
  const activityPush = await createApnsActivityProvider(apnsVoip);
  const workActivities = activityPush
    ? new WorkActivities(prisma, encryptionKey, activityPush)
    : undefined;
  return { pushTokens, notifications, workActivities };
}

/**
 * The chat apps this deployment connects. `pollInboundMessages` is true only in the one process
 * that registers the inbound sink: Telegram allows a single getUpdates consumer.
 */
export function configuredMessaging(input: {
  prisma: PrismaClient;
  secrets: SecretStore;
  jobs: JobPublisher;
  env: MessagingEnvironmentValues & { slackClientId?: string; slackClientSecret?: string };
  deploymentModelConfigured: boolean;
  openSignup: boolean;
  pollInboundMessages: boolean;
  deploymentCodecs?: readonly DeploymentMessagingProviderCodec[];
  /** A surface to use as is, in place of the configured one. */
  override?: MessagingSurface;
}) {
  if (input.override) {
    return { messaging: input.override, installations: undefined, telegram: undefined };
  }
  const { env } = input;
  const platforms = messagingPlatformsFromEnv(env, {
    pollInboundMessages: input.pollInboundMessages,
  }).filter((platform) => platform.provider !== "slack" || !env.slackClientId);
  const envSurface = isMessagingSurfaceEnabled(platforms, {
    deploymentModelConfigured: input.deploymentModelConfigured,
    openSignup: input.openSignup,
  })
    ? new ChatSdkMessagingSurface(platforms)
    : undefined;
  const codecs = input.deploymentCodecs ?? registeredDeploymentMessagingCodecs();
  const allowDeployment =
    codecs.length > 0 &&
    (!isVitestRuntime() || input.deploymentCodecs !== undefined) &&
    (!input.openSignup || input.deploymentModelConfigured);
  const surface = allowDeployment
    ? new DeploymentMessagingSurface(
        new DeploymentMessagingSettings(input.prisma, input.secrets, codecs),
        {
          pollInboundMessages: input.pollInboundMessages,
          inboundOrigin: env.inboundOrigin,
        },
        envSurface,
      )
    : envSurface;
  // People's own Telegram bots, beside whatever the deployment runs. Never live under the test
  // runner, like the deployment's surface.
  const operatorTokens = [
    env.telegramBotToken,
    ...(env.telegramBots ?? []).map((bot) => bot.botToken),
  ].filter((token): token is string => Boolean(token));
  const telegramBots = isVitestRuntime()
    ? undefined
    : new TelegramBots({
        prisma: input.prisma,
        secrets: input.secrets,
        jobs: input.jobs,
        reservedTokens: operatorTokens,
        operatorBot: Boolean(surface?.platforms().some((p) => p.provider === "telegram")),
      });
  const secret = randomBytes(32).toString("hex");
  const telegramSurface = telegramBots
    ? new InstalledMessagingSurface(telegramBots, telegramOwnBot(secret), surface, {
        ownerOnly: true,
      })
    : undefined;
  return {
    ...installedMessaging(input.prisma, input.secrets, env, telegramSurface ?? surface, input.jobs),
    telegram:
      telegramBots && telegramSurface
        ? { bots: telegramBots, surface: telegramSurface, secret }
        : undefined,
  };
}

/** The configured meeting and calendar providers and the services over them. */
export async function createMeetingServices(input: {
  prisma: PrismaClient;
  jobs: JobPublisher;
  events: ThreadEvents;
  webOrigin: string;
  /** Where bots' computers are, so they can join meetings without a paid provider. */
  sandbox?: SandboxProvider;
  home?: AgentHomeStore;
  dataDir?: string;
}) {
  const { prisma, jobs, events, sandbox, home, dataDir } = input;
  const computers = sandbox && home && dataDir ? { sandbox, home, dataDir } : undefined;
  const { meeting: provider, calendar: calendarProvider } = await configuredMeetingProviders(
    process.env,
    computers && { prisma, jobs, events, ...computers },
  );
  // Live voice in a call needs a provider that can play the bot's media page.
  const media =
    provider && !provider.describe().capabilities.local ? configuredMeetingMedia() : undefined;
  const meetings = new MeetingService({
    prisma,
    jobs,
    events,
    provider,
    spaceIds: provider && configuredMeetingSpaces(provider),
    buildJoin: media?.buildJoin,
  });
  const calendar =
    calendarProvider &&
    new MeetingCalendarService({
      prisma,
      jobs,
      provider: calendarProvider,
      webOrigin: input.webOrigin,
      oauthStateKey: resolveMeetingSigningKey(),
      enabled: (spaceId) => meetings.enabled(spaceId),
      buildJoin: media?.buildJoin ?? ((join) => join),
      publish: async ({ spaceId, userId }) => {
        await events.publishSpaceChange?.(meetingCalendarScope(spaceId, userId), "meetingCalendar");
      },
    });
  /** What the run runtime needs of meetings, the same in the API and the worker. */
  const runtimeDeps = {
    meetingWork: provider && meetings.work.bind(meetings),
    meetingCalendarSync:
      calendar && (({ connectionId }: { connectionId: string }) => calendar.sync(connectionId)),
    chatMeetings: meetings,
  };
  return { provider, media, meetings, calendar, runtimeDeps };
}

/** Closes what every server process holds, after its own work has stopped. */
export async function closeServerFoundation(
  { prisma, secrets, realtime }: Pick<ServerFoundation, "prisma" | "secrets" | "realtime">,
  held: {
    jobs: Pick<JobPublisher, "close">;
    connectors: { mcp: { close(): Promise<void> }; installed: { close(): Promise<void> } };
  },
) {
  await held.jobs.close();
  await secrets.close();
  await realtime.close();
  await held.connectors.mcp.close();
  await held.connectors.installed.close();
  await bestEffort("disconnect database client", prisma.$disconnect());
}
