import type { ActivityStep } from "@lares/contracts";
import { t } from "@lingui/core/macro";

/** What a bot is doing right now, from the step its runtime reported. */
export function activityStepLabel({ action, subject }: ActivityStep): string {
  switch (action) {
    case "command":
      return t`Running a command`;
    case "your_command":
      return t`Running a command on your computer`;
    case "your_computer":
      return t`Using your computer`;
    case "read_file":
      return subject ? t`Reading ${subject}` : t`Reading a file`;
    case "write_file":
      return subject ? t`Writing ${subject}` : t`Writing a file`;
    case "attach_file":
      return subject ? t`Attaching ${subject}` : t`Attaching a file`;
    case "open_file":
      return subject ? t`Opening ${subject}` : t`Opening a file`;
    case "list_files":
      return t`Looking through files`;
    case "web_search":
      return subject ? t`Searching the web for ${subject}` : t`Searching the web`;
    case "read_page":
      return subject ? t`Reading ${subject}` : t`Reading a web page`;
    case "open_page":
      return subject ? t`Opening ${subject}` : t`Opening a web page`;
    case "use_page":
      return t`Using a web page`;
    case "look_screen":
      return t`Looking at the screen`;
    case "use_computer":
      return t`Using the computer`;
    case "read_calendar":
      return t`Reading your calendar`;
    case "update_calendar":
      return t`Updating your calendar`;
    case "read_email":
      return t`Reading email`;
    case "send_email":
      return t`Sending an email`;
    case "update_email":
      return t`Updating email`;
    case "read_table":
      return t`Reading a table`;
    case "create_table":
      return t`Creating a table`;
    case "update_table":
      return t`Updating a table`;
    case "make_table":
      return t`Making a table`;
    case "make_chart":
      return t`Making a chart`;
    case "show_products":
      return t`Gathering products`;
    case "make_image":
      return t`Creating an image`;
    case "make_video":
      return t`Creating a video`;
    case "write_page":
      return t`Writing a page`;
    case "read_pages":
      return t`Checking your pages`;
    case "save_memory":
      return t`Saving a note to memory`;
    case "read_memory":
      return t`Checking memory`;
    case "read_history":
      return t`Looking back through the chat`;
    case "ask_teammate":
      return t`Asking another bot`;
    case "delegate":
      return subject ? t`Handing work to ${subject}` : t`Handing work to a helper`;
    case "schedule":
      return t`Updating a routine`;
    case "read_schedule":
      return t`Checking routines`;
    case "read_bots":
      return t`Checking your bots`;
    case "update_bot":
      return t`Setting up a bot`;
    case "organize":
      return t`Organizing your bots`;
    case "connect_app":
      return t`Connecting an app`;
    case "read_skill":
      return t`Reading a skill`;
    case "update_skill":
      return t`Updating a skill`;
    case "find_tool":
      return t`Finding the right tool`;
    case "ask_you":
      return t`Preparing a question for you`;
    case "message_you":
      return t`Writing to you`;
    case "call":
      return t`Placing a call`;
    case "named":
      return subject ?? t`Using a tool`;
    case "using":
      return subject ? t`Using ${subject}` : t`Using a tool`;
    case "app":
      return t`Using a connected app`;
    case "tool":
      return t`Using a tool`;
  }
}

/** The line shown while a run is paused on the person. */
export function waitingOnYouLabel(waiting: "approval" | "answer" | "takeover"): string {
  if (waiting === "approval") return t`Waiting for your approval`;
  if (waiting === "takeover") return t`Waiting for you to take over`;
  return t`Waiting for your answer`;
}

/** The live line when no step says more: a queued run has not begun. */
export function idleActivityLabel(statuses: readonly string[]): string {
  return statuses.length > 0 && statuses.every((status) => status === "queued")
    ? t`Starting…`
    : t`Thinking…`;
}
