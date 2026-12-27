import type { CreateBotInput } from "@lares/contracts";
import type { Href } from "expo-router";
import { selectedSpaceId, spaceSelectionSeq } from "../api/api";
import { hapticSuccess } from "../native/haptics";
import type { SaveSend } from "../query/query";
import { addToSearchInbox, isSearchInboxSession, searchInboxSession } from "../search/search-inbox";
import { notifyInboxChanged } from "./inbox-changes";

/**
 * Whether this would be the account's first bot with no model yet. Such a bot could not answer,
 * so it waits until a model is set up on the computer.
 */
async function firstBotNeedsModel(send: SaveSend) {
  // Authoritative roster so a slow home fetch does not treat later bots as first.
  // A failed list is unknown: create the bot rather than assume it is the first.
  const existing = await send("bots/list", undefined).catch(() => null);
  if (existing?.length !== 0) return false;
  return Boolean((await send("me", undefined).catch(() => null))?.needsModel);
}

/** Where a request was asked from; it must not act after any account, server or Space switch. */
function askedHere() {
  const session = searchInboxSession();
  const space = selectedSpaceId();
  const selection = spaceSelectionSeq();
  return {
    session,
    unchanged: () =>
      isSearchInboxSession(session) &&
      spaceSelectionSeq() === selection &&
      selectedSpaceId() === space,
  };
}

/** `created` once the chat is opened; otherwise the screen says why or just closes. */
export type InboxBotOutcome = "created" | "needsModel" | "stale";

/**
 * Creates the bot named on the New bot screen and opens its chat. Every request goes through
 * `send`, the caller's save, which pins it to the bot's server, session and Space.
 * Throws when the bot could not be created.
 */
export async function createInboxBot({
  input,
  openChat,
  send,
}: {
  input: Pick<CreateBotInput, "name" | "color" | "id" | "description">;
  openChat: (href: Href) => void;
  send: SaveSend;
}): Promise<InboxBotOutcome> {
  // Taken before the requests, so a bot that lands after a session switch is dropped.
  const asked = askedHere();
  const needsModel = await firstBotNeedsModel(send);
  // Create was asked for here; after any account, server or Space switch, even back, it does nothing.
  if (!asked.unchanged()) return "stale";
  if (needsModel) return "needsModel";
  const bot = await send("bots/create", { ...input, notifyOnFinish: true });
  if (!isSearchInboxSession(asked.session)) return "stale";
  hapticSuccess();
  notifyInboxChanged();
  addToSearchInbox({ kind: "bot", bot }, asked.session);
  openChat({ pathname: "/thread", params: { botId: bot.id, name: bot.name } });
  void send("onboarding/start", { botId: bot.id }).catch(() => undefined);
  return "created";
}
