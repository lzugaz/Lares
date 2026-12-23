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
      title: msg`A calmer chat`,
      line: msg`Replies read like a page, with a roomier message box.`,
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
      title: msg`Talk anytime`,
      line: msg`The mic and Call button are always there, and the built-in voice works on Windows.`,
      opens: "voice",
    },
  ],
};

export function whatsNewFor(version: string): readonly Highlight[] | undefined {
  return WHATS_NEW[version];
}
