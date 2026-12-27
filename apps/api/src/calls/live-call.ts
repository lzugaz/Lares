import type { LiveCallEvent, VoiceProvider } from "@lares/adapter-kit";
import { isSpeechModelId, voiceCatalogEntry } from "@lares/adapters";
import type { Actor, SettingsScope } from "@lares/contracts";
import { AI_CONSENT_REQUIRED } from "@lares/contracts";
import {
  ClientError,
  callClientNonce,
  callSpokenText,
  sliceWellFormed,
  speechFromBlocks,
} from "@lares/core";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  findVoiceCredential,
  IsolationError,
  runAsTenant,
  storedMessageBlocks,
} from "@lares/db";
import { bestEffort, getLogger } from "@lares/logging";
import { assertOnlineAllowed } from "../account/privacy-mode.js";
import { assertTeachingSendAllowed } from "../bots/taught-skills.js";
import type { RouterDeps } from "../router.js";
import { sendAsUser } from "../threads/thread-send.js";
import { resolveThreadTarget, threadHead } from "../threads/thread-target.js";
import { hasCredentialVoiceConsent } from "../voice/credential-consent.js";
import { liveCallInstructions } from "./live-call.prompt.js";
import { LIVE_CALL_TOOLS } from "./live-call.tool-definition.js";
import type { LiveCallChat, LiveCallSession } from "./live-call-session.js";
import { createLiveCallSession } from "./live-call-session.js";
import {
  loadVoiceCredential,
  voiceContext,
  voiceProviderFor,
  withVoiceConnection,
} from "./voice.js";

const HISTORY_MESSAGES = 20;
const HISTORY_LINE_CHARS = 600;

/** The live calls this server process controls. */
export function createLiveCalls(
  /** Tests pass a fake service. */
  provider: typeof voiceProviderFor = voiceProviderFor,
) {
  const sessions = new Map<string, { userId: string; session: LiveCallSession }>();
  return {
    provider,
    sessions,
    async closeForUser(userId: string): Promise<void> {
      await Promise.all(
        [...sessions.values()]
          .filter((entry) => entry.userId === userId)
          .map((entry) => entry.session.close()),
      );
    },
    async closeAll(): Promise<void> {
      await Promise.all([...sessions.values()].map((entry) => entry.session.close()));
    },
  };
}
export type LiveCalls = ReturnType<typeof createLiveCalls>;

/** The bot, only for the person who owns it: a shared bot's other members cannot call on it live. */
async function ownedBot(deps: RouterDeps, actor: Actor, botId: string) {
  const bot = await deps.prisma.bot.findFirst({
    where: { id: botId, spaceId: actor.spaceId, userId: actor.userId, archivedAt: null },
    select: { name: true, instructions: true, voiceId: true },
  });
  if (!bot) throw new IsolationError();
  return bot;
}

function liveCallChoice(deps: RouterDeps, userId: string) {
  return deps.prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { liveCallProvider: true, liveCallModel: true },
  });
}

/** What Voice settings and the call button need to know about live calls. */
export async function liveCallStatus(deps: RouterDeps, actor: Actor, scope?: SettingsScope) {
  const { liveCallProvider: provider, liveCallModel } = await liveCallChoice(deps, actor.userId);
  if (!provider) return {};
  const model = liveCallModel ?? "";
  const choice = { liveCallChoice: { provider, model } };
  const live = voiceCatalogEntry(provider)?.liveCall;
  if (!live || !(await findVoiceCredential(deps.prisma, actor, provider, scope))) return choice;
  return { ...choice, liveCall: { provider, model, channel: live.channel } };
}

export async function setLiveCall(
  deps: RouterDeps,
  calls: LiveCalls,
  actor: Actor,
  input: { provider: string | null; model: string },
) {
  const model = input.model.trim();
  if (input.provider) {
    if (
      !voiceCatalogEntry(input.provider)?.liveCall ||
      !(await findVoiceCredential(deps.prisma, actor, input.provider))
    ) {
      throw new ClientError(
        "BAD_REQUEST",
        "Connect a voice provider that offers live calls first.",
      );
    }
    if (model && !isSpeechModelId(model)) {
      throw new ClientError("BAD_REQUEST", "That speech model id is not valid.");
    }
  }
  await deps.prisma.user.update({
    where: { id: actor.userId },
    data: { liveCallProvider: input.provider, liveCallModel: model || null },
  });
  if (!input.provider) await calls.closeForUser(actor.userId);
}

/** The person's own key for the provider, never a server's and never another provider's. */
async function ownLiveConnection(
  deps: RouterDeps,
  calls: LiveCalls,
  actor: Actor,
  provider: string,
  signal?: AbortSignal,
): Promise<{
  voice: VoiceProvider;
  loaded: NonNullable<Awaited<ReturnType<typeof loadVoiceCredential>>>;
}> {
  const loaded = await loadVoiceCredential(deps, actor, provider, undefined, signal);
  const voice = await calls.provider(deps, provider);
  if (!loaded || loaded.deployment || !voice.openLiveCall || !voice.endLiveCall) {
    throw new ClientError("BAD_REQUEST", "Connect your own voice provider key in Voice settings.");
  }
  return { voice, loaded };
}

export async function startLiveCall(
  deps: RouterDeps,
  calls: LiveCalls,
  actor: Actor,
  input: { botId: string; callId: string; offer: string; opening?: string; signal?: AbortSignal },
): Promise<{ answer: string; ref: string }> {
  const bot = await ownedBot(deps, actor, input.botId);
  const target = await resolveThreadTarget(deps.prisma, actor, { botId: input.botId });
  const { threadId } = target;
  await assertTeachingSendAllowed(deps.prisma, actor, input.botId);
  const choice = await liveCallChoice(deps, actor.userId);
  if (!choice.liveCallProvider) {
    throw new ClientError("BAD_REQUEST", "Live calls are turned off in Voice settings.");
  }
  await assertOnlineAllowed(deps.prisma, actor.userId, "live calls");
  const provider = choice.liveCallProvider;
  const { voice, loaded } = await ownLiveConnection(deps, calls, actor, provider, input.signal);
  if (
    !(await hasCredentialVoiceConsent(deps.prisma, actor, provider, loaded.apiKey, "transcribe"))
  ) {
    throw new ClientError("FORBIDDEN", AI_CONSENT_REQUIRED, "AI_CONSENT_REQUIRED");
  }
  const rows = await deps.prisma.message.findMany({
    where: { threadId, role: { in: ["user", "bot"] } },
    orderBy: { seq: "desc" },
    take: HISTORY_MESSAGES,
  });
  const history = rows.reverse().flatMap((row) => {
    const text = sliceWellFormed(callSpokenText(storedMessageBlocks(row)), HISTORY_LINE_CHARS);
    return text ? [{ role: row.role === "user" ? ("user" as const) : ("bot" as const), text }] : [];
  });
  // Followed from before the call opens, so nothing a run does in between is missed.
  const { cursor } = await threadHead(deps.prisma, target);
  // One live call per person: a forgotten one must not keep running beside the new one.
  await calls.closeForUser(actor.userId);

  const following = new AbortController();
  let ref: string | undefined;
  const session = createLiveCallSession({
    callId: input.callId,
    chat: liveCallChat(deps, actor, { botId: input.botId, threadId, callId: input.callId }),
    onClosed: () => {
      following.abort();
      if (ref) calls.sessions.delete(ref);
    },
  });
  const call = await withVoiceConnection(provider, loaded.linked, () =>
    voice.openLiveCall!(
      {
        apiKey: loaded.apiKey,
        model: choice.liveCallModel ?? undefined,
        voiceId: bot.voiceId || loaded.cred.voiceId || undefined,
        instructions: liveCallInstructions({
          botName: bot.name,
          botInstructions: bot.instructions,
          history,
        }),
        tools: LIVE_CALL_TOOLS,
        offer: input.offer,
        onEvent: (event: LiveCallEvent) => session.onEvent(event),
        signal: input.signal,
      },
      // The call outlives this request, so the provider keeps a context that is never aborted.
      voiceContext(actor),
    ),
  ).catch(async (error: unknown) => {
    await session.close();
    throw error;
  });
  ref = call.ref;
  calls.sessions.set(ref, { userId: actor.userId, session });
  session.attach(call, input.opening?.trim() || undefined);
  void bestEffort(
    "follow the chat of a live call",
    runAsTenant(actor, async () => {
      for await (const event of deps.events.follow(threadId, cursor, following.signal)) {
        session.onThreadEvent(event);
      }
    }),
  );
  return { answer: call.answer, ref };
}

export async function endLiveCall(
  deps: RouterDeps,
  calls: LiveCalls,
  actor: Actor,
  input: { botId: string; ref: string },
): Promise<void> {
  await ownedBot(deps, actor, input.botId);
  const held = calls.sessions.get(input.ref);
  if (held) {
    if (held.userId !== actor.userId) throw new IsolationError();
    await held.session.close();
    return;
  }
  // Another server process holds it: the provider ends it, with this person's own key.
  const { liveCallProvider } = await liveCallChoice(deps, actor.userId);
  if (!liveCallProvider) return;
  const { voice, loaded } = await ownLiveConnection(deps, calls, actor, liveCallProvider);
  await voice.endLiveCall!(loaded.apiKey, input.ref, voiceContext(actor));
}

function liveCallChat(
  deps: RouterDeps,
  actor: Actor,
  target: { botId: string; threadId: string; callId: string },
): LiveCallChat {
  const { botId, threadId, callId } = target;
  const send = (text: string, createRun: boolean) =>
    deps.events.sendUserMessage({
      spaceId: actor.spaceId,
      threadId,
      botId,
      userId: actor.userId,
      authorUserId: actor.userId,
      blocks: [{ kind: "text", text }],
      prompt: text,
      trigger: "user",
      clientNonce: callClientNonce(callId),
      createRun,
    });
  return {
    record: (role, text) =>
      runAsTenant(actor, async () => {
        if (role === "user") {
          await send(text, false);
          return;
        }
        const blocks = [{ kind: "text" as const, text }];
        const seq = await deps.prisma.$transaction(async (tx) => {
          const message = await createThreadMessageInTransaction(tx, {
            threadId,
            role: "bot",
            botId,
            blocks,
            clientNonce: callClientNonce(callId),
          });
          const event = await appendEventInTransaction(tx, {
            spaceId: actor.spaceId,
            threadId,
            botId,
            type: "thread.message.created",
            payload: { messageId: message.id, role: "bot", blocks, callId },
          });
          return event.seq;
        });
        await deps.events.notify(threadId, seq);
      }),
    handOff: (text) =>
      runAsTenant(actor, async () => {
        // An approval or a code is only ever given on screen, so nothing spoken is sent while
        // one is open.
        const waiting = await deps.prisma.run.findFirst({
          where: { threadId, status: { in: ["waiting_input", "waiting_takeover"] } },
          select: { id: true },
        });
        if (waiting) return "waiting";
        const sent = await sendAsUser(deps, actor, {
          botId,
          text,
          clientNonce: callClientNonce(callId),
          expectedThreadId: threadId,
        });
        return { runId: sent.runId ?? null };
      }),
    reply: (runId) =>
      runAsTenant(actor, async () => {
        const rows = await deps.prisma.message.findMany({
          where: { threadId, runId, role: "bot" },
          orderBy: { seq: "asc" },
        });
        const reply = rows
          .map((row) => speechFromBlocks(storedMessageBlocks(row)))
          .filter(Boolean)
          .join("\n");
        if (!reply) getLogger().info("live call run finished without a spoken reply");
        return reply;
      }),
  };
}
