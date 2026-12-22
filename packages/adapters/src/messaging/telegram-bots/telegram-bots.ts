import type {
  MessagingInstallation,
  MessagingInstallationStore,
  SecretStore,
} from "@lares/adapter-kit";
import type { Actor } from "@lares/contracts";
import { anySignal, ClientError, deadlineSignal } from "@lares/core";
import type { PrismaClient } from "@lares/db";
import {
  IsolationError,
  isUniqueViolation,
  LeaseHeldError,
  runAsSystem,
  withLease,
} from "@lares/db";
import { getLogger } from "@lares/logging";
import type { TelegramApiCall } from "../../providers/messaging/telegram/telegram-bot-api.js";
import {
  TelegramApiError,
  telegramBotApi,
} from "../../providers/messaging/telegram/telegram-bot-api.js";
import type { TelegramPollProblem } from "../../providers/messaging/telegram/telegram-polling.js";
import { pollTelegramBot } from "../../providers/messaging/telegram/telegram-polling.js";
import type { SecretCleanup, SecretCleanupDeps } from "../../secrets/secret-cleanup.js";
import {
  cleanUpUnsavedSecret,
  finishSecretCleanup,
  recordSecretCleanup,
  savedSecretIn,
} from "../../secrets/secret-cleanup.js";
import { removeBotInstallations, removeInstallation } from "../messaging-installations.js";

const PROVIDER = "telegram";
/** A BotFather token: the bot's numeric id, then its secret. */
const TOKEN_PATTERN = /^(\d{3,20}):[A-Za-z0-9_-]{30,100}$/;
const CALL_DEADLINE_MS = 10_000;
/** How often this process looks for a bot no process is polling. Connecting starts at once. */
const SWEEP_MS = 30_000;
const LEASE_MS = 60_000;
/**
 * Telegram numbers updates afresh after a week without any, and a saved offset above the new
 * numbers would discard them, so an old offset is not sent.
 */
const OFFSET_MAX_AGE_MS = 6 * 24 * 60 * 60_000;

type TelegramBotConnection = {
  id: string;
  /** "@name" */
  username: string;
  botId: string;
  problem?: TelegramPollProblem;
};

interface TelegramPollHooks {
  /** Handles one update for an installation; false to have it delivered again. */
  deliver: (installationId: string, update: unknown) => Promise<boolean>;
  /** The connection's state changed, so its owner's screens read it again. */
  changed: (userId: string) => Promise<unknown>;
}

/**
 * The Telegram bots people connect with their own tokens: one per person, stored as a messaging
 * installation with the token sealed. Exactly one process polls each, holding a lease on the bot.
 */
export class TelegramBots implements MessagingInstallationStore {
  private readonly api: TelegramApiCall;
  private readonly polling = new Map<string, { stop: AbortController; done: Promise<void> }>();
  private hooks: TelegramPollHooks | undefined;
  private sweeper: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly deps: {
      prisma: PrismaClient;
      secrets: SecretStore;
      jobs: SecretCleanupDeps["jobs"];
      /** Tokens the deployment already runs, which nobody may connect a second time. */
      reservedTokens?: readonly string[];
      /** The deployment has its own Telegram bot, so people are not asked for one. */
      operatorBot?: boolean;
      api?: TelegramApiCall;
    },
  ) {
    this.api = deps.api ?? telegramBotApi();
  }

  get operatorBot(): boolean {
    return Boolean(this.deps.operatorBot);
  }

  private get cleanup(): SecretCleanupDeps {
    const { prisma, secrets, jobs } = this.deps;
    return { prisma, secrets, jobs };
  }

  /** Connects the caller's bot, or gives it a new token, answering as `botId`. */
  async connect(actor: Actor, input: { botId: string; token: string }): Promise<void> {
    const token = input.token.trim();
    const telegramId = TOKEN_PATTERN.exec(token)?.[1];
    if (!telegramId) throw tokenRejected();
    const { prisma, secrets } = this.deps;
    const bot = await runAsSystem("choose a bot for a Telegram connection", () =>
      prisma.bot.findFirst({
        where: {
          id: input.botId,
          userId: actor.userId,
          archivedAt: null,
          space: {
            pausedAt: null,
            deletingAt: null,
            memberships: { some: { userId: actor.userId } },
          },
        },
        select: { id: true, spaceId: true },
      }),
    );
    if (!bot) throw new IsolationError("Bot not found");
    const me = (await this.call(token, "getMe")) as { id?: unknown; username?: unknown } | null;
    if (String(me?.id) !== telegramId || typeof me?.username !== "string") throw tokenRejected();
    const reserved = this.deps.reservedTokens?.some((other) => other.startsWith(`${telegramId}:`));
    if (reserved) throw botInUse();
    const username = `@${me.username}`;

    const connectedId = await runAsSystem("connect a Telegram bot", async () => {
      const [existing, another] = await Promise.all([
        prisma.messagingInstallation.findUnique({
          where: { provider_workspaceId: { provider: PROVIDER, workspaceId: telegramId } },
        }),
        prisma.messagingInstallation.findFirst({
          where: { provider: PROVIDER, userId: actor.userId, workspaceId: { not: telegramId } },
          select: { id: true },
        }),
      ]);
      if (existing && existing.userId !== actor.userId) throw botInUse();
      if (another) {
        throw new ClientError(
          "CONFLICT",
          "Disconnect your current Telegram bot first.",
          "TELEGRAM_ALREADY_CONNECTED",
        );
      }
      // getUpdates is refused while a webhook is set.
      await this.call(token, "deleteWebhook", { drop_pending_updates: false });
      const id = existing?.id ?? crypto.randomUUID().replaceAll("-", "");
      const sealed = await secrets.put(
        token,
        {
          operationId: id,
          traceId: id,
          spaceId: bot.spaceId,
          userId: actor.userId,
          signal: deadlineSignal(CALL_DEADLINE_MS),
        },
        { recordId: id },
      );
      const unsaved: SecretCleanup = {
        kind: "messaging_installation",
        recordId: id,
        ref: sealed.ciphertext,
      };
      const replaced: SecretCleanup | undefined = existing
        ? { ...unsaved, ref: existing.ciphertext }
        : undefined;
      const fields = {
        workspaceName: username,
        ciphertext: sealed.ciphertext,
        pollProblem: null,
        botId: bot.id,
        spaceId: bot.spaceId,
      };
      try {
        await prisma.$transaction(async (tx) => {
          if (existing) {
            // A linked chat follows the bot's Space, so move it only with its own link.
            const { botId: _botId, spaceId: _spaceId, ...renewed } = fields;
            const updated = await tx.messagingInstallation.updateMany({
              where: { id, userId: actor.userId, ciphertext: existing.ciphertext },
              data: renewed,
            });
            if (updated.count !== 1) throw new Error("Telegram connection changed; try again");
            if (replaced) await recordSecretCleanup(this.cleanup, tx, replaced);
          } else {
            await tx.messagingInstallation.create({
              data: {
                id,
                provider: PROVIDER,
                workspaceId: telegramId,
                userId: actor.userId,
                ...fields,
              },
            });
          }
          await savedSecretIn(this.cleanup, tx, sealed.ciphertext);
        });
      } catch (error) {
        await cleanUpUnsavedSecret(this.cleanup, unsaved);
        // Someone else connected this bot first.
        if (isUniqueViolation(error)) throw botInUse();
        throw error;
      }
      if (replaced) await finishSecretCleanup(this.cleanup, replaced);
      return id;
    });
    await this.stopPolling(connectedId);
    this.poll({ id: connectedId, workspaceId: telegramId });
  }

  async disconnect(actor: Actor): Promise<void> {
    await runAsSystem("disconnect a Telegram bot", async () => {
      const installations = await this.deps.prisma.messagingInstallation.findMany({
        where: { provider: PROVIDER, userId: actor.userId },
      });
      for (const installation of installations) {
        await this.stopPolling(installation.id);
        await removeInstallation(this.cleanup, installation);
      }
    });
  }

  async connectionOf(userId: string): Promise<TelegramBotConnection | null> {
    const row = await runAsSystem("read a person's Telegram connection", () =>
      this.deps.prisma.messagingInstallation.findFirst({
        where: { provider: PROVIDER, userId },
        select: { id: true, workspaceName: true, botId: true, pollProblem: true },
      }),
    );
    if (!row) return null;
    const problem = row.pollProblem as TelegramPollProblem | null;
    return {
      id: row.id,
      username: row.workspaceName,
      botId: row.botId,
      ...(problem ? { problem } : {}),
    };
  }

  removeForBot(bot: { id: string; spaceId: string; userId: string }): Promise<void> {
    return removeBotInstallations(this.cleanup, bot);
  }

  get(provider: string, workspaceId: string) {
    return this.load({ provider_workspaceId: { provider, workspaceId } });
  }

  getById(id: string) {
    return this.load({ id });
  }

  async removeWorkspace(provider: string, workspaceId: string): Promise<void> {
    await runAsSystem("remove a Telegram connection", async () => {
      const row = await this.deps.prisma.messagingInstallation.findUnique({
        where: { provider_workspaceId: { provider, workspaceId } },
      });
      if (row) await removeInstallation(this.cleanup, row);
    });
  }

  /** Polls every connected bot no other process holds. Call in the process that takes messages. */
  startPolling(hooks: TelegramPollHooks): Promise<void> {
    this.hooks = hooks;
    this.sweeper = setInterval(() => void this.sweep(), SWEEP_MS);
    this.sweeper.unref?.();
    return this.sweep();
  }

  async stopReceiving(): Promise<void> {
    this.hooks = undefined;
    clearInterval(this.sweeper);
    await Promise.all([...this.polling.keys()].map((id) => this.stopPolling(id)));
  }

  private async sweep(): Promise<void> {
    try {
      const rows = await runAsSystem("find Telegram bots to poll", () =>
        this.deps.prisma.messagingInstallation.findMany({
          where: { provider: PROVIDER, bot: { archivedAt: null } },
          select: { id: true, workspaceId: true, pollProblem: true },
        }),
      );
      for (const row of rows) if (row.pollProblem !== "revoked") this.poll(row);
    } catch (error) {
      getLogger().error("finding Telegram bots to poll failed", { error });
    }
  }

  private poll(installation: { id: string; workspaceId: string }): void {
    const hooks = this.hooks;
    if (!hooks || this.polling.has(installation.id)) return;
    const stop = new AbortController();
    const done = runAsSystem("poll a connected Telegram bot", () =>
      // Keyed by the bot, so one token has one getUpdates consumer across processes.
      withLease(
        this.deps.prisma,
        `telegram-poll:${installation.workspaceId}`,
        { ttlMs: LEASE_MS },
        (lease) => this.pollWith(installation.id, hooks, anySignal([stop.signal, lease.signal])),
      ),
    )
      .catch((error: unknown) => {
        if (error instanceof LeaseHeldError || stop.signal.aborted) return;
        getLogger().warn("Telegram polling stopped; a later sweep restarts it", { error });
      })
      .finally(() => {
        if (this.polling.get(installation.id)?.stop === stop) this.polling.delete(installation.id);
      });
    this.polling.set(installation.id, { stop, done });
  }

  private async pollWith(id: string, hooks: TelegramPollHooks, signal: AbortSignal) {
    const { prisma, secrets } = this.deps;
    const row = () => prisma.messagingInstallation.findUnique({ where: { id } });
    const started = await row();
    if (!started) return;
    const { ciphertext, userId } = started;
    const token = await secrets.load(ciphertext, id);
    // Every write names the token it was read with, so a poller of a replaced one changes nothing.
    const current = { id, ciphertext };
    await pollTelegramBot({
      token,
      api: this.api,
      signal,
      read: async () => {
        const latest = await this.activeRow({ id });
        if (latest?.ciphertext !== ciphertext) return null;
        const fresh =
          latest.pollOffsetAt && Date.now() - latest.pollOffsetAt.getTime() < OFFSET_MAX_AGE_MS;
        return { offset: fresh && latest.pollOffset !== null ? Number(latest.pollOffset) : null };
      },
      deliver: (update) => hooks.deliver(id, update),
      commit: async (offset) => {
        await prisma.messagingInstallation.updateMany({
          where: current,
          data: { pollOffset: BigInt(offset), pollOffsetAt: new Date() },
        });
      },
      report: async (problem) => {
        const latest = await row();
        if (latest?.ciphertext !== ciphertext || latest.pollProblem === problem) return;
        await prisma.messagingInstallation.updateMany({
          where: current,
          data: { pollProblem: problem },
        });
        await hooks.changed(userId);
      },
    });
  }

  private async stopPolling(id: string): Promise<void> {
    const running = this.polling.get(id);
    if (!running) return;
    running.stop.abort();
    await running.done;
  }

  private async load(
    where: { id: string } | { provider_workspaceId: { provider: string; workspaceId: string } },
  ): Promise<MessagingInstallation | null> {
    return runAsSystem("resolve a connected Telegram bot", async () => {
      const row = await this.activeRow(where);
      if (!row) return null;
      const { ciphertext, ...installation } = row;
      return { ...installation, credential: await this.deps.secrets.load(ciphertext, row.id) };
    });
  }

  /** A connection works while its owner still has its bot and Space. */
  private async activeRow(
    where: { id: string } | { provider_workspaceId: { provider: string; workspaceId: string } },
  ) {
    const row = await this.deps.prisma.messagingInstallation.findUnique({ where });
    if (row?.provider !== PROVIDER) return null;
    const [bot, member] = await Promise.all([
      this.deps.prisma.bot.findFirst({
        where: { id: row.botId, spaceId: row.spaceId, userId: row.userId, archivedAt: null },
        select: { id: true },
      }),
      this.deps.prisma.spaceMember.findFirst({
        where: { spaceId: row.spaceId, userId: row.userId },
        select: { id: true },
      }),
    ]);
    return bot && member ? row : null;
  }

  /** A Bot API call made for the person waiting, refused in words they can act on. */
  private async call(
    token: string,
    method: "getMe" | "deleteWebhook",
    params: Record<string, unknown> = {},
  ): Promise<unknown> {
    try {
      return await this.api(token, method, params, deadlineSignal(CALL_DEADLINE_MS));
    } catch (error) {
      if (!(error instanceof TelegramApiError)) throw error;
      if (error.status === 401 || error.status === 404) throw tokenRejected();
      throw new ClientError(
        "SERVICE_UNAVAILABLE",
        "Couldn't reach Telegram. Try again.",
        "TELEGRAM_UNREACHABLE",
      );
    }
  }
}

function tokenRejected() {
  return new ClientError(
    "BAD_REQUEST",
    "Telegram didn't accept that token.",
    "TELEGRAM_TOKEN_REJECTED",
  );
}

function botInUse() {
  return new ClientError(
    "CONFLICT",
    "That Telegram bot is already connected.",
    "TELEGRAM_BOT_IN_USE",
  );
}
