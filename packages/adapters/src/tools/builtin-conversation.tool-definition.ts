import type { ConnectorTool } from "@lares/adapter-kit";
import {
  BotSecretName,
  botSecretDestinationSchema,
  GenerateSecretInput,
  LOGIN_FIELD_LIMIT,
  MAX_MORE_ASK_QUESTIONS,
  MEMORY_INDEX_PATH,
  PAGE_ICON_COLORS,
  PAGE_LIST_MAX_LIMIT,
  ProductsInputSchema,
  SecretAskPurpose,
  SecretHttpRequest,
} from "@lares/contracts";
import { botMemoryMaxBytes } from "@lares/core/node/bot-memory-limit";
import { z } from "zod";
import {
  SUGGEST_TEAM_LEARNING_CONTENT_DESCRIPTION,
  SUGGEST_TEAM_LEARNING_DESCRIPTION,
} from "../memory/memory-suggestions.prompt.js";
import { messageUserMaxLength } from "../runs/lifecycle/user-progress.js";
import { allowPrivateHttpSecretOrigins } from "../secrets/bot-secrets.js";

const memoryEntryUntil = z
  .string()
  .optional()
  .describe(
    "For an instruction or state the user set for a period: the last date it holds (YYYY-MM-DD) or the event that ends it. Omit for lasting facts.",
  );
const memoryEntryOldText = (action: string) =>
  z
    .string({ error: `${action} needs old_text, the entry to change.` })
    .min(1, `${action} needs old_text, the entry to change.`);
const replaceContentError =
  "replace needs content, the entry's new text. Use remove to drop an entry.";

export const RememberInputSchema = z.object({
  operations: z
    .array(
      z.discriminatedUnion("action", [
        z.object({
          action: z.literal("add"),
          content: z.string({ error: "add needs content." }).min(1, "add needs content."),
          until: memoryEntryUntil,
        }),
        z.object({
          action: z.literal("replace"),
          old_text: memoryEntryOldText("replace"),
          content: z
            .string({ error: replaceContentError })
            .min(1, replaceContentError)
            .describe("The entry's new text."),
          until: memoryEntryUntil,
        }),
        z.object({ action: z.literal("remove"), old_text: memoryEntryOldText("remove") }),
      ]),
    )
    .default([]),
  path: z
    .string()
    .optional()
    .describe(`Another existing memory document to edit. Defaults to ${MEMORY_INDEX_PATH}.`),
  shared: z
    .boolean()
    .optional()
    .describe(
      "Edit the Space's shared memory, read by every bot here: rules, decisions and facts about the user or team that all bots should follow. Your own role and how you work stay in yours.",
    ),
  about_user: z
    .boolean()
    .optional()
    .describe(
      "Edit the person's own profile, which only they and all their bots see: the name they go by, family, diet, work, how they like to be spoken to. Replace an entry that changed instead of adding a second.",
    ),
  location: z
    .string()
    .optional()
    .describe(
      "With about_user: the person's city or area, replacing the saved one; empty clears it.",
    ),
});

// The owner flag can land in process.env after static imports run (loadRootEnv
// parses .env once the entry module is already executing), so the model-facing
// surface is built lazily on first tool access instead of at module scope.
let secretAskSurface:
  | {
      description: string;
      inputSchema: ConnectorTool["inputSchema"];
    }
  | undefined;
function secretAskToolSurface() {
  const allowPrivateHttpOrigins = allowPrivateHttpSecretOrigins();
  secretAskSurface ??= {
    description: `Collect a credential in a masked field. Supply credential to save a named API credential for this bot and user at one ${
      allowPrivateHttpOrigins
        ? "HTTPS origin, or an HTTP origin on a private LAN host"
        : "HTTPS origin"
    }, or connectionId for a one-use connector code. Credential names must start with a lowercase letter and use only lowercase letters, digits, hyphens, or underscores (max 64 characters). For a website login the user wants saved, use auth {type:"login"} with the HTTPS origin of the sign-in form's page or frame, and fields with the labels the site signs in with (default Username and Password); the card asks for each, and browser_act fill_secret types one by its label. The user decides which fields are hidden: a hidden field is typed only into a password field. A field whose label is an ID, phone, email or username starts visible on the card and any other starts hidden, so label each field by what the site calls it. If one is refused in another field, ask again with replace true so the user can make it visible. The user may choose not to save a login: the result then says saved false, the login works only until this run ends, and a later run must ask again, so never say it was saved. For a value this bot's shell commands need, use auth {type:"command"} with no origin; it is exported to them as an environment variable named after the credential in upper case with hyphens as underscores (netbird-setup-key becomes $NETBIRD_SETUP_KEY); browser_act fill_secret cannot type it, so never use it for a website sign-in. Use auth {type:"card"} for a payment card, which you see only as brand, last four and expiry, and {type:"contact"} for an address, phone or email named for who or where (home, mom); neither has an origin. Existing named credentials are reused unless replace is true, as is a site's saved login. A sign-in without a password, such as fields ["ID number","Phone"], still uses auth {type:"login"}; never ask for those in chat or on the screen. For a code the site texted or emailed somewhere you cannot read, use oneTimeCode {origin} with the page's HTTPS origin: you never see the code, browser_act fill_code types it, and a wrong or new code needs a new request. Never ask for a code in chat. For CAPTCHA, passkeys, or anything else that needs the live desktop, call request_takeover.`,
    inputSchema: {
      oneOf: [
        {
          type: "object",
          properties: {
            label: { type: "string" },
            purpose: { type: "string", enum: SecretAskPurpose.options },
            // Input shape, so origin stays optional for a command variable.
            credential: z.toJSONSchema(
              botSecretDestinationSchema({ allowPrivateHttpOrigin: allowPrivateHttpOrigins }),
              { io: "input" },
            ),
            replace: {
              type: "boolean",
              description: "Ask the user to replace a saved value or a login's site.",
            },
            fields: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: LOGIN_FIELD_LIMIT,
              description:
                "For a login: the labels of the values the site signs in with, in order, such as Email and Password or ID number and Phone number.",
            },
          },
          required: ["label", "purpose", "credential"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: {
            label: { type: "string" },
            purpose: { type: "string", enum: SecretAskPurpose.options },
            connectionId: { type: "string" },
          },
          required: ["label", "purpose", "connectionId"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: {
            label: { type: "string" },
            purpose: { type: "string", enum: SecretAskPurpose.options },
            oneTimeCode: {
              type: "object",
              properties: { origin: { type: "string" } },
              required: ["origin"],
              additionalProperties: false,
            },
          },
          required: ["label", "purpose", "oneTimeCode"],
          additionalProperties: false,
        },
      ],
    },
  };
  return secretAskSurface;
}

/** Questions, messages, secrets, plots, pages and connectors. */
const askQuestionProperties = {
  question: { type: "string", maxLength: 240 },
  options: {
    type: "array",
    items: { type: "string", minLength: 1, maxLength: 80 },
    minItems: 2,
    maxItems: 4,
    uniqueItems: true,
  },
};

export const conversationTools: ConnectorTool[] = [
  {
    name: "ask_user",
    description:
      "Ask the user a short multiple-choice question on a card, then wait. Use this instead of listing two to four choices in text; they can still type their own. Ask all you need at once: up to two more questions go in `more`, never on a second card. One they skip is yours to decide. Put the content the user is deciding about, such as a draft email, in `detail`.",
    inputSchema: {
      type: "object",
      properties: {
        ...askQuestionProperties,
        detail: { type: "string", maxLength: 4_000 },
        more: {
          type: "array",
          maxItems: MAX_MORE_ASK_QUESTIONS,
          items: {
            type: "object",
            properties: askQuestionProperties,
            required: ["question", "options"],
          },
        },
      },
      required: ["question", "options"],
    },
  },
  {
    name: "message_user",
    // Read lazily: the cap comes from process.env, which may be filled after import.
    get description() {
      return `Send a short message to the user in this chat now. Does not end your turn. Never send tool logs, thinking, or a play-by-play of your calls. HARD LIMIT: cut off silently at ${messageUserMaxLength()} characters, so never put a report or any long-form content here \u2014 it will arrive mangled and the user will never see the rest.`;
    },
    get inputSchema() {
      return {
        type: "object",
        properties: {
          message: {
            type: "string",
            maxLength: messageUserMaxLength(),
            description: "Short message the user sees \u2014 longer text is silently truncated.",
          },
        },
        required: ["message"],
      };
    },
  },
  {
    name: "request_secret",
    get description() {
      return secretAskToolSurface().description;
    },
    // The original schema is credential XOR connectionId. The wire schema is one
    // object, so a valid credential may also carry connectionId; the executor
    // keeps that credential and uses connectionId only when no credential was sent.
    get inputSchema() {
      return secretAskToolSurface().inputSchema;
    },
  },
  {
    name: "generate_secret",
    description:
      'Create a random password or key and save it for this bot and user; you never see the value. For a new website account, use type "login" with the sign-up site and the username, then type both into the form with browser_act fill_secret; add command: true only when a CLI also needs the password and the site offers no token or browser sign-in for it; that saves it as the command variable <name>-password too. For a value shell commands need, such as a database password you are setting up, use type "command"; it is exported like a request_secret command variable, so pass it from the environment instead of writing it out. Set rules only when the site or tool restricts characters, for example symbols: false for a value inside a URL. An existing credential is never replaced.',
    inputSchema: z.toJSONSchema(GenerateSecretInput, { io: "input" }),
  },
  {
    name: "list_secrets",
    description:
      "List saved credentials with their destinations and command variables, cards (brand, last four, expiry), contacts (all fields) and notes on when to use each. Values are never returned.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "secret_request",
    description:
      "Make an authenticated HTTPS request using a saved credential name. The backend injects authentication only at its saved origin. Redirects are rejected; response echoes of the credential are redacted. Use normal request URLs and bodies without secret placeholders. A paged response returns its Link header as links (request links.next to read on) and paging headers such as x-next-page or x-total-count in headers; when an API pages by headers, build the next page's URL by that API's rules. A missing links.next alone does not mean the list is complete.",
    inputSchema: z.toJSONSchema(SecretHttpRequest, { io: "input" }),
  },
  {
    name: "forget_secret",
    description:
      "Remove a saved credential for this bot and user, preventing future requests from using it.",
    inputSchema: z.toJSONSchema(z.object({ name: BotSecretName })),
  },
  {
    name: "make_chart",
    description:
      'Make a chart from tabular data and attach it to the chat: use this first for any chart. Pick a type and pass rows; x and y are inferred when left out (first text or date column for x, numeric columns for y), several y columns or a series column both work, and messy numbers ("$1,234", "12%", "1.2k") and dates ("Jan 2026") are read for you. Types: line, area, stacked_area, bar, horizontal_bar, grouped_bar, stacked_bar, percent_stacked_bar, pie, donut, scatter (size makes bubbles), histogram, heatmap, box, combo (bars plus lines), kpi (big number with change and trend). Call with {"help": true} for one example per type. An error names the column to fix.',
    inputSchema: {
      type: "object",
      properties: {
        help: { type: "boolean", description: "List the chart types with an example each." },
        type: {
          type: "string",
          enum: [
            "line",
            "area",
            "stacked_area",
            "bar",
            "horizontal_bar",
            "grouped_bar",
            "stacked_bar",
            "percent_stacked_bar",
            "pie",
            "donut",
            "scatter",
            "histogram",
            "heatmap",
            "box",
            "combo",
            "kpi",
          ],
        },
        title: { type: "string" },
        subtitle: { type: "string" },
        data: {
          description: "Rows as objects, or CSV/TSV text with a header line.",
          anyOf: [{ type: "array", items: { type: "object" } }, { type: "string" }],
        },
        data_path: {
          type: "string",
          description: "Workspace path of a .csv, .tsv or .json file to use instead of data.",
        },
        x: { type: "string", description: "Category, date or number column for the x axis." },
        y: {
          description: "Value column, or several for one series each.",
          anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
        },
        series: { type: "string", description: "Column that splits the data into series." },
        size: { type: "string", description: "Numeric column that sizes scatter dots." },
        value_format: { type: "string", enum: ["number", "currency", "percent", "compact"] },
        currency: { type: "string", description: 'Currency code such as "EUR"; default USD.' },
        stacked: { type: "boolean" },
        horizontal: { type: "boolean" },
        sort: { type: "string", enum: ["none", "asc", "desc"] },
        x_label: { type: "string" },
        y_label: { type: "string" },
        annotate_last: { type: "boolean", description: "Label the last value of each line." },
        path: {
          type: "string",
          description: "Output PNG path in this bot's home. Default charts/plot-<n>.png.",
        },
        attach: {
          type: "boolean",
          description: "Attach the chart to the chat (default true).",
        },
      },
      required: ["type"],
    },
  },
  {
    name: "render_plot",
    description:
      'Advanced charts as a raw Observable Plot spec; use make_chart first and this only for what it cannot draw (facets, maps, regression, custom marks). Renders a PNG and attaches it to the chat. Backed by Observable Plot: bar, line, area, scatter, histogram, heatmap, box plot, facets, and more via a declarative JSON spec. Call with {"charts": true} FIRST to list every chart type with a complete runnable example spec ({"charts": "<keyword>"} searches), then copy the closest example and substitute your rows and columns. {"help": true} returns the full guide. Pass rows inline as data, or data_path for a .csv/.tsv/.json file in your home.',
    inputSchema: {
      type: "object",
      properties: {
        charts: {
          description:
            'true lists all chart types with runnable example specs; a keyword string (e.g. "distribution", "share", "trend") searches them.',
        },
        help: {
          type: "boolean",
          description: "Return the full render_plot skill guide instead of rendering.",
        },
        spec: {
          type: "object",
          description:
            "Declarative Observable Plot spec: {title?, width?, height?, x?, y?, color?, fx?, fy?, marks: [{type, options, transform?, data?}]}.",
        },
        data: {
          type: "array",
          description: "Rows as objects, shared by marks without their own data.",
        },
        data_path: {
          type: "string",
          description:
            "Workspace path of a .csv, .tsv, or .json rows file to load instead of inline data.",
        },
        path: {
          type: "string",
          description: "Output PNG path in this bot's home. Default charts/plot-<n>.png.",
        },
        attach: {
          type: "boolean",
          description: "Attach the rendered PNG to the chat (default true).",
        },
      },
    },
  },
  {
    name: "show_products",
    description:
      "Show product cards in the chat, one call for the whole set: when the answer is products to compare or buy, or the user asks to see ones already named. href is the product's own page, never a search, home or category page: leave out images, price or rating you do not have and they are read from it. An item with no photo still gets a card. Never invent a link, photo, price or rating. The cards show only these details, so say why you picked each one in your reply.",
    inputSchema: z.toJSONSchema(ProductsInputSchema, { io: "input" }),
  },
  {
    name: "show_table",
    description:
      'Show a clean, sortable table card in the chat. Use it whenever the answer is rows and columns: comparisons, lists with attributes, results, schedules, top-N lists, records, anything of more than a few rows or columns. The reader can sort, filter, copy to a spreadsheet and download. Use render_plot instead when the point is a trend or shape, and plain text for one or two facts. Pass rows as data: objects, arrays whose first row is the header, or CSV/TSV/markdown table text; or data_path for a .csv, .tsv, .json or .xlsx file in your home. Numbers, currency ("$1,234"), percents ("12%"), dates, links and yes/no are detected and formatted for you; set columns[].format only to override. Percent columns show 12 as 12%, and fractions such as 0.12 as 12%. Say what the table shows in your reply; do not repeat its rows. Up to 5,000 rows are kept.',
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short heading above the table." },
        data: {
          description:
            "The rows: an array of objects, an array of arrays with the header first, or CSV, TSV or markdown table text.",
        },
        data_path: {
          type: "string",
          description: "Path of a .csv, .tsv, .json or .xlsx file in your home, instead of data.",
        },
        columns: {
          type: "array",
          description:
            "Columns to show, in order; omit for all. Each is a column name or an object.",
          items: {
            anyOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  name: { type: "string", description: "The column's name in the data." },
                  label: { type: "string", description: "Heading to show instead of the name." },
                  format: {
                    type: "string",
                    enum: [
                      "text",
                      "number",
                      "currency",
                      "percent",
                      "date",
                      "link",
                      "badge",
                      "boolean",
                    ],
                  },
                  currency: { type: "string", description: 'Code such as "EUR" (default USD).' },
                  decimals: { type: "integer", description: "Digits after the point, 0 to 10." },
                  align: { type: "string", enum: ["left", "center", "right"] },
                },
                required: ["name"],
              },
            ],
          },
        },
        sort_by: { type: "string", description: "Column to sort by first." },
        sort_desc: { type: "boolean", description: "Sort largest or latest first." },
        group_by: { type: "string", description: "Column whose values become group headings." },
        totals: {
          type: "array",
          description:
            'Numeric columns to total in a footer row: names, or {column, op: "sum" | "avg"}.',
          items: {
            anyOf: [
              { type: "string" },
              {
                type: "object",
                properties: {
                  column: { type: "string" },
                  op: { type: "string", enum: ["sum", "avg"] },
                },
                required: ["column"],
              },
            ],
          },
        },
        highlight: {
          type: "array",
          description:
            'Color cells that meet a rule, e.g. {"column": "Change", "op": "<", "value": 0, "tone": "bad"}. The first matching rule wins.',
          items: {
            type: "object",
            properties: {
              column: { type: "string" },
              op: { type: "string", enum: [">", ">=", "<", "<=", "=", "!=", "contains"] },
              value: { type: ["string", "number"] },
              tone: { type: "string", enum: ["good", "bad", "neutral"] },
            },
            required: ["column", "op", "value", "tone"],
          },
        },
      },
    },
  },
  {
    name: "save_page",
    description:
      'Save a page the user opens from the chat: a dashboard, report, tracker or comparison. Pass the page as JSX source written against the Lares page kit; call with {"help": true} first for the kit guide. Problems come back with line numbers and nothing is saved. To change a page, pass its pageId with edits (applied together, or not at all) or full source; pass only pageId to read its current source. A result with sharedByLink is a page the user shared: anyone with its link sees each save at once. A read also returns readerState: what the user set on the page controls that save.',
    inputSchema: {
      type: "object",
      properties: {
        help: { type: "boolean", description: "Return the page kit guide instead of saving." },
        list: {
          type: "boolean",
          description: `List up to ${PAGE_LIST_MAX_LIMIT} matching pages with their pageIds, newest first.`,
        },
        query: {
          type: "string",
          description: "When listing pages, search by part of the title.",
        },
        cursor: {
          type: "object",
          description: "Pass nextCursor from the previous page list with the same query.",
          properties: { pageId: { type: "string" }, updatedAt: { type: "string" } },
          required: ["pageId", "updatedAt"],
        },
        pageId: { type: "string", description: "The page to read or update." },
        title: { type: "string", description: "Page title; required for a new page." },
        source: { type: "string", description: "The whole page as JSX." },
        edits: {
          type: "array",
          description: "Changes to the current source; each find must occur exactly once.",
          items: {
            type: "object",
            properties: { find: { type: "string" }, replace: { type: "string" } },
            required: ["find", "replace"],
          },
        },
        icon: {
          type: "string",
          description: "The page's app icon: one of the kit's icon names. Set it on a new page.",
        },
        iconColor: { type: "string", enum: [...PAGE_ICON_COLORS] },
        pin: {
          type: "boolean",
          description: "Pin or unpin the page in the user's sidebar.",
        },
        images: {
          type: "object",
          description:
            'Pictures to keep with the page, each shown in the source as "image:<name>". Map each name to an http(s) address, a chat file\'s artifactId or a path on your computer. Later saves keep the ones the source still shows.',
          additionalProperties: { type: "string" },
        },
      },
    },
  },
  {
    name: "add_mcp_server",
    description:
      "Connect a remote MCP tool server to this Space when the user asks you to add one and provides the details (URL, optional token/headers). The server is created immediately and an approval card appears in the chat; its tools reach you once the user approves it there. Do not invent endpoints; only use details the user provided. Local (stdio) servers can only be added by an admin in Settings.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'Display name, e.g. "Brex".' },
        transport: {
          type: "string",
          enum: ["streamable_http", "sse"],
          description: "streamable_http for modern HTTP servers, sse for legacy HTTP servers.",
        },
        endpoint: {
          type: "string",
          description: "HTTPS URL of the remote MCP server.",
        },
        headers: {
          type: "object",
          description: 'HTTP headers for remote transports, e.g. {"Authorization": "Bearer ..."}.',
        },
        secret: {
          type: "string",
          description: "Static access token, equivalent to an Authorization: Bearer header.",
        },
        assign_to_self: {
          type: "boolean",
          description:
            "Assign the server to you so its tools are usable in this conversation (default true).",
        },
      },
      required: ["name", "transport", "endpoint"],
    },
  },
  {
    name: "remove_mcp_server",
    description:
      "Remove one of the user's remote MCP tool servers from this Space when they ask, along with its saved credentials. Local (stdio) servers are removed in Settings.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The server's display name." },
      },
      required: ["name"],
    },
  },
  {
    name: "remember",
    // Read lazily: the limit comes from process.env, which may be filled after import.
    get description() {
      return `Edit your memory; replace needs old_text and the new content. Each entry is one lasting fact in a short plain sentence, not an instruction to yourself. Record a decision as it now stands, not a dated log of who approved what when; when memory holds such a log, replace all of it with the current state; keep long approved text in a file and its path here. Open loops such as waiting for a reply, task progress, one-off details and promises do not belong; the lasting result of finished work, such as where it was saved, does. Operations apply all or none, and the ${botMemoryMaxBytes() / 1024} KB limit counts only the result, so one call can make room and add: remove what ended or is outdated, merge duplicates, rewrite dated histories as how things now stand, or move detail to a file, rather than abbreviating.`;
    },
    inputSchema: z.toJSONSchema(RememberInputSchema, { io: "input" }),
  },
  {
    name: "delete_shared_memory",
    description:
      "Delete a Space shared memory document when the user asks. MEMORY.md cannot be deleted; edit it with remember instead.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Document name, for example team.md." },
      },
      required: ["path"],
    },
  },
  {
    name: "suggest_team_learning",
    description: SUGGEST_TEAM_LEARNING_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", description: SUGGEST_TEAM_LEARNING_CONTENT_DESCRIPTION },
      },
      required: ["content"],
    },
  },
];
