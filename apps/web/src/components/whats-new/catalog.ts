import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type { SettingsSection } from "../../pages/shell/shell-overlay-url";

export interface Highlight {
  title: MessageDescriptor;
  line: MessageDescriptor;
  /** The settings page where the person can try it. */
  opens?: SettingsSection;
}

/** What the desktop app shows once after updating to a version. Add an entry at each release. */
const WHATS_NEW: Readonly<Record<string, readonly Highlight[]>> = {
  "0.1.6": [
    {
      title: msg`A personal assistant`,
      line: msg`New accounts start with Assistant, a bot that gets to know you.`,
    },
    {
      title: msg`Ask about my screen`,
      line: msg`Turn on a shortcut to ask about the window in front.`,
      opens: "computer",
    },
    {
      title: msg`Share your screen`,
      line: msg`Let a bot see your screen during a call.`,
    },
    {
      title: msg`Tables`,
      line: msg`Fill in simple spreadsheets together with your bots.`,
      opens: "labs",
    },
    {
      title: msg`Images and video`,
      line: msg`Connect fal or Higgsfield so your bots can make them.`,
      opens: "models",
    },
    {
      title: msg`Voice fixes`,
      line: msg`Built-in voice and transcription now work on Windows and Linux.`,
    },
  ],
};

export function whatsNewFor(version: string): readonly Highlight[] | undefined {
  return WHATS_NEW[version];
}
