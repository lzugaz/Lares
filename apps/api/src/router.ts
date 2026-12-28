import { createHmac } from "node:crypto";
import type {
  AgentHomeStore,
  AgentRunRequest,
  ArtifactStore,
  JobPublisher,
  MediaGenerationProvider,
  MemoryStore,
  NotificationProvider,
  PaymentWalletProvider,
  ProductAnalytics,
  SandboxProvider,
  SecretStore,
  TransactionalEmailProvider,
} from "@lares/adapter-kit";
import type {
  CloudAgentConnection,
  CodexLiveCatalog,
  ComputerSignInClient,
  ConnectorRegistry,
  createPageRevisions,
  EncryptedSecretStore,
  Experiments,
  FaviconResolver,
  IntegrationProviderSettings,
  McpConnector,
  McpEventClient,
  McpOAuthBroker,
  McpOAuthDefaultClientSettings,
  MeetingCalendarService,
  MeetingService,
  MemoryProviderResolver,
  MessagingDelivery,
  MessagingInstallations,
  PersonalCliHostCheck,
  PersonalCliProber,
  PhoneCallService,
  PiOAuthLogins,
  PlanLimitsReader,
  PluginMarketplace,
  PluginRepoFetcher,
  PluginTextReader,
  ProtectedBrowserLauncher,
  ProviderCatalogCache,
  PushTokenStore,
  RemoteConnectorDependencies,
  ScreenHelperDeps,
  TelegramBots,
  TicketChangeNotifier,
  UserCloudAgents,
  UserDeviceGateway,
  verifyModelServesAgents,
  WorkActivities,
} from "@lares/adapters";
import { computerProviderRegistry, computerSignInClient } from "@lares/adapters";
import type { Auth } from "@lares/auth";
import type { LabFeature, ModelCredential, NavLink } from "@lares/contracts";
import type { BoardEvents, PrismaClient, ThreadEvents } from "@lares/db";
import type { BillingService } from "./billing/billing.js";
import type { CreditCode } from "./billing/credit-codes.js";
import { apiKeysRoutes } from "./bot-access/api-key-routes.js";
import type { LiveCalls } from "./calls/live-call.js";
import type { VoiceDeps } from "./calls/voice.js";
import type { AppEnv } from "./env.js";
import { screenHelperRoutes } from "./live/screen-helper-routes.js";
import { botTeamRoutes } from "./marketplace/bot-team-routes.js";
import { meetingCalendarRoutes } from "./meetings/calendar/calendar-routes.js";
import type { createMeetingAnswers } from "./meetings/meeting-answers.js";
import { meetingRoutes } from "./meetings/meeting-routes.js";
import { phoneCallRoutes } from "./phone-calls/phone-call-routes.js";
import { accountRoutes } from "./routes/account.js";
import { availabilityRoutes } from "./routes/availability.js";
import { boardsRoutes } from "./routes/boards.js";
import { botAvatarRoutes } from "./routes/bot-avatars.js";
import { botsRoutes } from "./routes/bots.js";
import { calendarRoutes } from "./routes/calendar.js";
import { capabilitiesRoutes } from "./routes/capabilities.js";
import { collectionsRoutes } from "./routes/collections.js";
import { computerRoutes } from "./routes/computer.js";
import { computerProviderRoutes } from "./routes/computer-provider.js";
import { connectionsRoutes } from "./routes/connections.js";
import { contentRoutes } from "./routes/content.js";
import { createRouterContext } from "./routes/context.js";
import { credentialProviderRoutes } from "./routes/credential-providers.js";
import { devicesRoutes } from "./routes/devices.js";
import { knowledgeFolderRoutes } from "./routes/knowledge-folders.js";
import { liveRoutes } from "./routes/live.js";
import { mailRoutes } from "./routes/mail.js";
import { mcpRoutes } from "./routes/mcp.js";
import { memoryRoutes } from "./routes/memory.js";
import { messagingRoutes } from "./routes/messaging.js";
import { modelsRoutes } from "./routes/models.js";
import { onboardingRoutes } from "./routes/onboarding.js";
import { organizationsRoutes } from "./routes/organizations.js";
import { ownerContactRoutes } from "./routes/owner-contact.js";
import { pagesRoutes } from "./routes/pages.js";
import { paymentWalletRoutes } from "./routes/payment-wallet.js";
import { pinsRoutes } from "./routes/pins.js";
import { routinesRoutes } from "./routes/routines.js";
import { spacesRoutes } from "./routes/spaces.js";
import { spendingLimitRoutes } from "./routes/spending-limit.js";
import { tablesRoutes } from "./routes/tables.js";
import { threadsRoutes } from "./routes/threads.js";
import { awayRoutes } from "./threads/away-routes.js";
import { waitingRoutes } from "./threads/waiting-routes.js";

export { botIntroPrompt } from "./bots/hidden-turns.prompt.js";
export { nextConnectionLabel } from "./models/model-credentials.js";
export { enqueueBotIntroRun } from "./routes/bots.js";
export { HEARTBEAT_MS, SESSION_RECHECK_MS } from "./routes/shared.js";
export { callMarkerClientNonce } from "./routes/threads.js";

export interface RouterDeps {
  meetings?: MeetingService;
  /** Calls bots place to phone numbers; absent where telephony is not configured. */
  phoneCalls?: PhoneCallService;
  meetingCalendar?: MeetingCalendarService;
  meetingAnswers?: ReturnType<typeof createMeetingAnswers>;
  pushTokens: PushTokenStore;
  /** Absent when the deployment cannot update a phone's live status card. */
  workActivities?: Pick<WorkActivities, "register" | "registerStarts" | "endSession">;
  /** Stops a call's ring on the owner's other devices once it is settled. */
  notifications?: NotificationProvider;
  analytics?: ProductAnalytics;
  experiments?: Experiments;
  cloudAgent?: CloudAgentConnection | null;
  userCloudAgents?: UserCloudAgents;
  /** The deployment's wallet provider; absent hides purchases. */
  paymentWallet?: PaymentWalletProvider | null;
  /** The computers people paired, never this server's own screen; absent when none can be. */
  userDevices?: Pick<UserDeviceGateway, "pairedSince">;
  browserEgressEnabled?: boolean;
  /** Every computer a bot may reach, this server's own screen included: what Live can use. */
  liveDevices?: Pick<UserDeviceGateway, "connected">;
  /** The floating box's own screen helper, which works without a bot. */
  screenHelper?: Omit<ScreenHelperDeps, "prisma">;
  prisma: PrismaClient;
  events: ThreadEvents;
  boardEvents: BoardEvents;
  ticketChanges: TicketChangeNotifier;
  auth: Auth;
  jobs: JobPublisher;
  pageRevisions?: Pick<ReturnType<typeof createPageRevisions>, "start" | "recipient">;
  sandbox: SandboxProvider;
  memory: MemoryStore;
  memoryProviders: MemoryProviderResolver;
  home: AgentHomeStore;
  secrets: SecretStore;
  /** Optional overrides for personal local CLI availability and model probing in tests. */
  personalCli?: {
    hostEligible?: PersonalCliHostCheck;
    probe?: PersonalCliProber;
  };
  /** The deployment's image and video provider, when one is configured. */
  mediaGeneration?: MediaGenerationProvider;
  organizationLoginBrowser?: {
    launch: ProtectedBrowserLauncher;
    encryption: EncryptedSecretStore;
  };
  oauthLogins: PiOAuthLogins<ModelCredential>;
  /** Live Codex catalog seam; defaults to the shared per-process cache. */
  codexCatalog?: CodexLiveCatalog;
  providerCatalog?: ProviderCatalogCache;
  /** Subscription allowance readings; defaults to the shared per-process cache. */
  planLimits?: PlanLimitsReader;
  /** HTTP transport for model connection checks and catalog probes. */
  modelConnectionFetch?: typeof fetch;
  /** Test-only stand-in for the website that serves Marketplace team files. */
  marketplaceFetch?: typeof fetch;
  /** One real request proving a newly keyed model can serve agents; absent skips it. */
  modelConnectionCheck?: typeof verifyModelServesAgents;
  /** Site icons for links; defaults to the per-process cache that fetches them. */
  favicons?: FaviconResolver;
  /** Detached refresh for an expired bearer, so the live catalog never refreshes inline. */
  refreshExpiredModelCredential?: (
    scope: { userId: string; spaceId: string },
    secretId: string,
    provider: string,
  ) => void;
  integrationSettings?: IntegrationProviderSettings;
  mcpOAuth?: McpOAuthBroker;
  /** The default OAuth clients `mcpOAuth` reads, which admins edit. */
  mcpOAuthDefaults?: McpOAuthDefaultClientSettings;
  /** Probes MCP server health; without it servers are never probed from here. */
  mcp?: Pick<McpConnector, "probe">;
  mcpEvents?: Pick<McpEventClient, "servers" | "types" | "validate">;
  connectors: ConnectorRegistry;
  remoteConnectors?: RemoteConnectorDependencies;
  pluginRepoFetcher?: PluginRepoFetcher;
  pluginMarketplace?: PluginMarketplace;
  pluginMarketplaceRead?: PluginTextReader;
  artifacts: ArtifactStore;
  dataDir: string;
  messagingInstallations?: MessagingInstallations;
  /** People's own Telegram bots. */
  telegramBots?: TelegramBots;
  /** Sends replies to the chat apps people message from; absent without one. */
  messagingDelivery?: MessagingDelivery;
  messaging?: {
    enabled: boolean;
    providers: string[];
    resolveProviders?: () => Promise<string[]>;
    addresses: Record<string, string>;
    resolveAddresses?: (signal?: AbortSignal) => Promise<Record<string, string>>;
    openSignup: boolean;
    /** The bot this server answers workspace channels as, without a workspace installation. */
    channelBot?: { botId: string; carries: (provider: string) => boolean };
  };
  /** Present only when the deployment bills; self-hosted installs leave it unset. */
  billing?: BillingService;
  email?: TransactionalEmailProvider;
  onEmailError?: (error: unknown) => void;
  speechSummary?: VoiceDeps["speechSummary"];
  /** The model a bot answers with, which a screen share checks can see pictures. */
  resolveModel?: (scope: {
    userId: string;
    spaceId: string;
    botId: string;
  }) => Promise<AgentRunRequest["model"]>;
  /** The live calls this process controls, so shutdown can end them. */
  liveCalls?: LiveCalls;
  env: {
    deploymentVoice?: NonNullable<VoiceDeps["env"]>["deploymentVoice"];
    /** Domain of bots' email addresses; unset when this server receives no email. */
    inboundEmailDomain?: string;
    /** The public origin webhooks reach, when an ingress provider publishes one. */
    publishedInboundOrigin?: string;
    navLinks?: NavLink[];
    adminEmails?: string[];
    creditCodes?: Map<string, CreditCode>;
    /** Labs features this deployment turns on for every account. */
    deploymentLabs?: LabFeature[];
    botCallsAllowed?: boolean;
    phoneCallRingSeconds?: number;
    maxUploadSizeBytes?: number;
    maxAttachmentsPerMessage?: number;
    maxApiKeysPerAccount?: number;
    apiKeyRequestsPerMinute?: number;
    agentRuntime: string;
    teamChatJudgeProvider?: string;
    teamChatJudgeModel?: string;
    defaultProvider: string;
    defaultModel: string;
    deploymentModelConfigured?: boolean;
    deploymentModelHostCredentials?: boolean;
    webOrigin: string;
    privacyPolicyUrl?: string;
    screenProxySecret: string;
    /** Keys the hash that names an invited address in the security log, so it can't be guessed. */
    invitationRecipientKey: string;
    sandboxProvider: string;
    gitSha?: string;
    integrationsCatalogUrl?: string;
    mcpAllowPrivateEndpoint?: boolean;
    desktopHostChoiceEnabled?: boolean;
    computerSettingsEnabled?: boolean;
    /** The apps this deployment registered with computer providers, so accounts sign in to them. */
    computerSignInClients?: ComputerSignInClient[];
    /** Signs computer sign-in state, so only the person who started one can finish it. */
    computerSignInKey?: string;
    mcpStdioEnabled?: boolean;
    mcpStdioAllowedCommands?: string[];
  };
}

export function createRouter(deps: RouterDeps) {
  const ctx = createRouterContext(deps);
  const { os } = ctx;

  return os.router({
    ...accountRoutes(ctx),
    ...apiKeysRoutes(ctx),
    ...meetingRoutes(ctx),
    ...phoneCallRoutes(ctx),
    ...meetingCalendarRoutes(ctx),
    ...spacesRoutes(ctx),
    ...organizationsRoutes(ctx),
    ...modelsRoutes(ctx),
    ...botsRoutes(ctx),
    ...botTeamRoutes(ctx),
    ...botAvatarRoutes(ctx),
    ...threadsRoutes(ctx),
    ...computerRoutes(ctx),
    ...computerProviderRoutes(ctx),
    ...memoryRoutes(ctx),
    ...routinesRoutes(ctx),
    ...boardsRoutes(ctx),
    ...capabilitiesRoutes(ctx),
    ...mcpRoutes(ctx),
    ...onboardingRoutes(ctx),
    ...availabilityRoutes(ctx),
    ...devicesRoutes(ctx),
    ...connectionsRoutes(ctx),
    ...messagingRoutes(ctx),
    ...contentRoutes(ctx),
    ...pagesRoutes(ctx),
    ...pinsRoutes(ctx),
    ...liveRoutes(ctx),
    ...screenHelperRoutes(ctx),
    ...collectionsRoutes(ctx),
    ...tablesRoutes(ctx),
    ...calendarRoutes(ctx),
    ...mailRoutes(ctx),
    ...paymentWalletRoutes(ctx),
    ...knowledgeFolderRoutes(ctx),
    ...ownerContactRoutes(ctx),
    ...waitingRoutes(ctx),
    ...awayRoutes(ctx),
    ...spendingLimitRoutes(ctx),
    ...credentialProviderRoutes(ctx),
  });
}

/** What the procedures read from the deployment's settings. */
export function routerEnv(env: AppEnv): RouterDeps["env"] {
  return {
    inboundEmailDomain: env.inboundEmail?.domain,
    publishedInboundOrigin: env.publishedInboundOrigin,
    deploymentLabs: env.deploymentLabs,
    deploymentVoice: env.deploymentVoice,
    botCallsAllowed: env.botCallsAllowed,
    phoneCallRingSeconds: env.phoneCallRingSeconds,
    navLinks: env.navLinks,
    adminEmails: env.adminEmails,
    creditCodes: env.creditCodes,
    maxUploadSizeBytes: env.maxUploadSizeBytes,
    maxAttachmentsPerMessage: env.maxAttachmentsPerMessage,
    maxApiKeysPerAccount: env.maxApiKeysPerAccount,
    apiKeyRequestsPerMinute: env.apiKeyRequestsPerMinute,
    agentRuntime: env.agentRuntime,
    defaultProvider: env.defaultProvider,
    defaultModel: env.defaultModel,
    teamChatJudgeProvider: env.teamChatJudgeProvider,
    teamChatJudgeModel: env.teamChatJudgeModel,
    deploymentModelConfigured: env.deploymentModelConfigured,
    deploymentModelHostCredentials: env.deploymentModelHostCredentials,
    webOrigin: env.webOrigin,
    privacyPolicyUrl: env.privacyPolicyUrl,
    screenProxySecret: env.screenProxySecret,
    invitationRecipientKey: createHmac("sha256", env.authSecret)
      .update("organization-invitation-recipient")
      .digest("hex"),
    sandboxProvider: env.sandboxProvider,
    gitSha: env.gitSha,
    integrationsCatalogUrl: env.integrationsCatalogUrl,
    mcpAllowPrivateEndpoint: env.mcpAllowPrivateEndpoint,
    desktopHostChoiceEnabled: Boolean(env.desktopStackToken),
    computerSettingsEnabled: env.computerSettingsEnabled,
    computerSignInClients: computerProviderRegistry.flatMap(
      (provider) => computerSignInClient(provider.id, env.sandboxOptions) ?? [],
    ),
    computerSignInKey: createHmac("sha256", env.authSecret)
      .update("computer-sign-in-state")
      .digest("hex"),
    mcpStdioEnabled: env.mcpStdioEnabled,
    mcpStdioAllowedCommands: env.mcpStdioAllowedCommands,
  };
}
