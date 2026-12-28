import type { MessageBlock } from "@lares/contracts";
import { productTextLines, toolStepsHistoryText } from "@lares/core";
import { Prisma } from "../generated/prisma/client.js";

function objectBlocks(blocks: Prisma.JsonValue): MessageBlock[] {
  if (!Array.isArray(blocks)) return [];
  return blocks.filter(
    (block) => block && typeof block === "object" && !Array.isArray(block),
  ) as MessageBlock[];
}

function toolSteps(block: MessageBlock): Extract<MessageBlock, { kind: "steps" }>["steps"] {
  return block.kind === "steps" && Array.isArray(block.steps)
    ? block.steps.filter((step) => typeof step?.label === "string")
    : [];
}

function conversationText(block: MessageBlock): string[] {
  if (block.kind === "subagent") return [block.task, block.result ?? ""].filter(Boolean);
  return [
    "text",
    "channel_message",
    "bot_message_received",
    "bot_message_sent",
    "handoff",
  ].includes(block.kind) &&
    "text" in block &&
    typeof block.text === "string"
    ? [block.text]
    : [];
}

/** Text only: progress, commands, secret prompts and tool traces are not exported content. */
export function historyMessageText(blocks: Prisma.JsonValue): string {
  return objectBlocks(blocks).flatMap(conversationText).join("\n");
}

/**
 * What history reads return to the bot: the message text plus an earlier reply's tool steps,
 * rendered in full (reads page through long text), so every search hit can be read.
 */
export function historyReadText(blocks: Prisma.JsonValue): string {
  return objectBlocks(blocks)
    .flatMap((block) => {
      const steps = toolSteps(block);
      if (steps.length) return [toolStepsHistoryText(steps, { full: true })];
      return block.kind === "products" ? productTextLines(block) : conversationText(block);
    })
    .join("\n");
}

/** The files and images a message carries, as their blocks. */
export function historyAttachmentBlocks(
  blocks: Prisma.JsonValue,
): Array<Extract<MessageBlock, { kind: "file" | "image" }>> {
  return objectBlocks(blocks).filter(
    (block): block is Extract<MessageBlock, { kind: "file" | "image" }> =>
      (block.kind === "file" || block.kind === "image") &&
      typeof block.artifactId === "string" &&
      typeof block.name === "string",
  );
}

/**
 * What history search matches: the message text, its tool steps' labels and notes, the names of
 * its attachments, and its products' titles, prices and stores. Mirrors the expression of
 * messages_history_search_products_idx.
 */
export function historySearchText(blocks: Prisma.JsonValue): string {
  const steps = objectBlocks(blocks).flatMap(toolSteps);
  return [
    historyMessageText(blocks),
    ...historyAttachmentBlocks(blocks).map((block) => block.name),
    ...steps.map((step) => step.label),
    ...steps.flatMap((step) => (typeof step.note === "string" ? [step.note] : [])),
    ...objectBlocks(blocks).flatMap((block) => productTextLines(block, { links: false })),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * What a person can read in the chat, which is all their search matches: message text, the
 * names of attachments and the titles of product cards. Tool steps, progress and subagent work are left out.
 */
export function chatSearchText(blocks: Prisma.JsonValue): string {
  return objectBlocks(blocks)
    .flatMap((block) => {
      if (block.kind === "subagent") return [];
      if (block.kind === "file" || block.kind === "image")
        return typeof block.name === "string" ? [block.name] : [];
      if (block.kind === "products")
        return Array.isArray(block.items)
          ? block.items.flatMap((item) => (typeof item?.title === "string" ? [item.title] : []))
          : [];
      return conversationText(block);
    })
    .join("\n");
}

/**
 * `chatSearchText` of an unencrypted message in SQL, as the JSON text Postgres renders. Mirrors
 * the expression of messages_chat_search_trgm_idx. A sealed block yields nothing.
 */
export const CHAT_SEARCH_TEXT = Prisma.sql`(jsonb_path_query_array(m.blocks, '$[*] ? (@.kind == "text" || @.kind == "channel_message" || @.kind == "bot_message_received" || @.kind == "bot_message_sent" || @.kind == "handoff").text')::text || jsonb_path_query_array(m.blocks, '$[*] ? (@.kind == "file" || @.kind == "image").name')::text || jsonb_path_query_array(m.blocks, '$[*] ? (@.kind == "products").items[*].title')::text)`;
