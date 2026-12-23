import type { ConnectorTool } from "@lares/adapter-kit";
import type { ActivityStep } from "@lares/contracts";
import { sanitizeSensitiveText } from "../pi-runtime-errors.js";
import { clipToolResultText } from "../pi-runtime-limits.js";

const SUBJECT_LIMIT = 60;

/** Built-in tools whose line needs nothing from the arguments. */
const PLAIN_ACTIONS: Record<string, ActivityStep["action"]> = {
  shell: "command",
  user_computer_shell: "your_command",
  user_computer_list: "your_computer",
  user_computer_observe: "your_computer",
  user_computer_act: "your_computer",
  list_files: "list_files",
  computer_observe: "look_screen",
  computer_act: "use_computer",
  press_keys: "use_computer",
  launch_app: "use_computer",
  browser_snapshot: "read_page",
  browser_act: "use_page",
  read_email: "read_email",
  send_email: "send_email",
  delete_email: "update_email",
  tables: "read_table",
  table_query: "read_table",
  table_create: "create_table",
  table_insert: "update_table",
  table_update: "update_table",
  table_delete_rows: "update_table",
  table_add_column: "update_table",
  table_change_column: "update_table",
  table_share: "update_table",
  table_link: "update_table",
  show_table: "make_table",
  render_plot: "make_chart",
  make_chart: "make_chart",
  show_products: "show_products",
  generate_image: "make_image",
  generate_video: "make_video",
  remember: "save_memory",
  save_memory: "save_memory",
  recall_memory: "read_memory",
  reflect_memory: "read_memory",
  read_memory_archive: "read_memory",
  read_history: "read_history",
  search_history: "read_history",
  ask_bot: "ask_teammate",
  message_bot: "ask_teammate",
  message_agent: "ask_teammate",
  handoff_to_bot: "ask_teammate",
  schedule_create: "schedule",
  schedule_update: "schedule",
  schedule_cancel: "schedule",
  create_child_routine: "schedule",
  schedule_list: "read_schedule",
  list_fleet: "read_bots",
  spawn_bot: "update_bot",
  update_bot: "update_bot",
  archive_bot: "update_bot",
  set_child_instructions: "update_bot",
  set_child_bot_model: "update_bot",
  connect_app: "connect_app",
  add_mcp_server: "connect_app",
  skill_read: "read_skill",
  find_tool: "find_tool",
  skill_create: "update_skill",
  skill_update: "update_skill",
  skill_delete: "update_skill",
  create_space: "organize",
  create_group: "organize",
  update_group: "organize",
  organize_bot: "organize",
  ask_user: "ask_you",
  request_secret: "ask_you",
  request_takeover: "ask_you",
  message_user: "message_you",
  contact_owner: "message_you",
  call_user: "call",
  place_call: "call",
};

/** What a connector's own tool name says it does with your calendar or email, if anything. */
function connectorAction(name: string): ActivityStep["action"] | undefined {
  const words = name.toLowerCase();
  const reads = /(^|_)(list|get|find|search|read|fetch)(_|$)/.test(words);
  if (/calendar/.test(words)) return reads ? "read_calendar" : "update_calendar";
  if (!/(gmail|email|mail)/.test(words)) return undefined;
  if (/(^|_)send(_|$)/.test(words)) return "send_email";
  return reads ? "read_email" : undefined;
}

function subject(value: unknown): string | undefined {
  const text = sanitizeSensitiveText(String(value ?? ""))
    .replaceAll(/\s+/g, " ")
    .trim();
  return text ? clipToolResultText(text, SUBJECT_LIMIT) : undefined;
}

/** A file's own name: the folders around it are the bot's business. */
function fileName(value: unknown) {
  return subject(
    String(value ?? "")
      .split(/[\\/]/)
      .filter((part) => part && part !== ".")
      .at(-1),
  );
}

/** A site's name alone, since the rest of an address can carry tokens. */
function siteName(value: unknown) {
  try {
    return subject(new URL(String(value)).hostname.replace(/^www\./, ""));
  } catch {
    return undefined;
  }
}

function step(action: ActivityStep["action"], about?: string): ActivityStep {
  return about ? { action, subject: about } : { action };
}

/**
 * The same call as the activity line, as data the apps can word in the reader's language. Carries
 * nothing from the arguments beyond a file name, a search, a site or a name the person chose.
 */
export function activityStep(
  toolName: string,
  args: unknown,
  tool: ConnectorTool | undefined,
  actions: readonly string[],
): ActivityStep {
  const record = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
  if (actions.length > 0) return step("using", actions.join(", "));
  if (tool?.label) return step("named", subject(tool.label));
  switch (toolName) {
    case "read_file":
      return step("read_file", fileName(record.path));
    case "write_file":
      return step("write_file", fileName(record.path));
    case "attach_file":
      return step("attach_file", record.screenshot === true ? undefined : fileName(record.path));
    case "open_path":
      return step("open_file", fileName(record.path));
    case "web_search":
      return step("web_search", subject(record.query));
    case "web_fetch":
      return step("read_page", siteName(record.url));
    case "browser_navigate":
      return step("open_page", siteName(record.url));
    case "run_subagent":
      return step("delegate", subject(record.name));
    case "workspace_calendar":
      return step(
        !record.action || record.action === "range" ? "read_calendar" : "update_calendar",
      );
    case "save_page":
      return step(record.help === true || record.list === true ? "read_pages" : "write_page");
  }
  const plain = PLAIN_ACTIONS[toolName];
  if (plain) return step(plain);
  const connector = tool?.route || toolName.startsWith("mcp__");
  if (!connector) return step("tool");
  return step(connectorAction(toolName) ?? "app");
}
