import type { ConnectorTool } from "@lares/adapter-kit";

const folder = { type: "string", description: "Folder name. Default INBOX." };
const uid = { type: "integer", minimum: 1, description: "Message id from search or read." };
const compose = {
  to: { type: "string", description: "Recipient addresses, comma separated." },
  cc: { type: "string", description: "Comma separated." },
  subject: { type: "string" },
  body: { type: "string", description: "Plain text." },
  in_reply_to: { type: "string", description: "Message-ID of the message being answered." },
};

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
  readOnly: boolean,
): ConnectorTool {
  return {
    name,
    description,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    readOnly,
  };
}

export const EMAIL_ACCOUNT_TOOLS: readonly ConnectorTool[] = [
  tool(
    "email_account_search_email",
    "List or search messages in the person's mailbox, newest first. Without filters it lists the latest.",
    {
      folder,
      query: { type: "string", description: "Words anywhere in the message." },
      from: { type: "string", description: "Sender; several separated by commas match any." },
      subject: { type: "string" },
      since: { type: "string", description: "ISO date, inclusive." },
      before: { type: "string", description: "ISO date, exclusive." },
      unread: { type: "boolean", description: "Only unread messages." },
      limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20." },
    },
    [],
    true,
  ),
  tool("email_account_list_folders", "List the mailbox folders.", {}, [], true),
  tool(
    "email_account_read_email",
    "Read one message. Reading does not mark it read.",
    { folder, uid },
    ["uid"],
    true,
  ),
  tool(
    "email_account_create_draft",
    "Save a draft in the Drafts folder without sending it.",
    compose,
    ["to", "subject", "body"],
    false,
  ),
  {
    ...tool(
      "email_account_send_email",
      "Send an email from the person's address.",
      compose,
      ["to", "subject", "body"],
      false,
    ),
    outgoingDraft: {
      kind: "email",
      source: "Email",
      keys: { to: "to", subject: "subject", body: "body" },
    },
  },
  tool(
    "email_account_move_email",
    "Move a message: archive, trash, inbox, or a folder name.",
    { folder, uid, to: { type: "string" } },
    ["uid", "to"],
    false,
  ),
  tool(
    "email_account_mark_email",
    "Mark a message read or unread.",
    { folder, uid, read: { type: "boolean" } },
    ["uid", "read"],
    false,
  ),
];
