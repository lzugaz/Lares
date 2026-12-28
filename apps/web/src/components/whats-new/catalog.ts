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
  "0.1.17": [
    {
      title: msg`Watch Mercury work`,
      line: msg`A red frame and its own pointer show what it does on your screen.`,
      opens: "computer",
    },
    {
      title: msg`Bots help each other`,
      line: msg`A bot can ask a better placed bot for help, and the chat shows it.`,
    },
    {
      title: msg`Search every message`,
      line: msg`Find anything said in any chat and jump straight to it.`,
    },
  ],
  "0.1.16": [
    {
      title: msg`Mercury works on Windows`,
      line: msg`It opens apps and tabs in a moment, and it hears quiet microphones.`,
      opens: "computer",
    },
    {
      title: msg`Faster speech to text`,
      line: msg`Your words show up much sooner on computers with enough memory.`,
    },
    {
      title: msg`Always on`,
      line: msg`Keep this computer awake and Lares reachable. The switch is in the sidebar.`,
      opens: "computer",
    },
    {
      title: msg`See which model wrote it`,
      line: msg`Each reply shows the AI model it came from.`,
    },
  ],
  "0.1.15": [
    {
      title: msg`Marketplace`,
      line: msg`Seven free teams for work, study and home. Look under the + menu.`,
    },
    {
      title: msg`Talk to Mercury anywhere`,
      line: msg`Hold its shortcut in any app, say what you want and let go.`,
      opens: "computer",
    },
    {
      title: msg`Live calls`,
      line: msg`Natural voice calls with your own OpenAI key.`,
      opens: "voice",
    },
    {
      title: msg`Safer updates on Windows`,
      line: msg`Lares stays open if Windows stops an update.`,
    },
  ],
  "0.1.14": [
    {
      title: msg`Mercury is faster`,
      line: msg`It starts while your model is still writing. Hold the microphone button to talk.`,
    },
    {
      title: msg`Newest chat on top`,
      line: msg`Bots and groups sort like text messages.`,
    },
    {
      title: msg`Tools in the sidebar`,
      line: msg`Tables, Board and the other Labs pages open beside your chats.`,
    },
  ],
  "0.1.13": [
    {
      title: msg`Wick checks for you`,
      line: msg`It looks again itself, keeps watching and tells you when something changes.`,
    },
    {
      title: msg`Goals`,
      line: msg`Bigger things get a plan, and you can see how far along it is.`,
    },
    {
      title: msg`Writes to you first`,
      line: msg`Wick can bring you something useful. Choose how often in its settings.`,
    },
  ],
  "0.1.12": [
    {
      title: msg`Mercury`,
      line: msg`It answers right away, talks while it works and stops when you speak.`,
      opens: "computer",
    },
    {
      title: msg`Long tasks`,
      line: msg`Mercury thinks tricky requests through and keeps going much longer.`,
    },
    {
      title: msg`Mouse and keyboard`,
      line: msg`Mercury can click, drag and type in any app on Windows.`,
    },
    {
      title: msg`A browser for bots`,
      line: msg`Bots on your computer now use your Chrome or Edge, in a window of their own.`,
    },
  ],
  "0.1.11": [
    {
      title: msg`Mercury`,
      line: msg`Fixed: it ignores people talking nearby, answers sooner and stays open.`,
      opens: "computer",
    },
    {
      title: msg`Windows updates`,
      line: msg`Fixed: updating no longer gets stuck on “Lares cannot be closed”.`,
    },
  ],
  "0.1.10": [
    {
      title: msg`Mercury`,
      line: msg`Fixed: it types your words in full and finds apps you just installed.`,
      opens: "computer",
    },
    {
      title: msg`Shopping`,
      line: msg`Fixed: price watches read more shops and prices like 1,299.`,
    },
    {
      title: msg`Web search`,
      line: msg`Fixed: a search tries again when the search service is busy.`,
    },
  ],
  "0.1.9": [
    {
      title: msg`Mercury`,
      line: msg`Say or type what you want done, and it happens on your computer.`,
      opens: "computer",
    },
    {
      title: msg`Meet Wick`,
      line: msg`Your personal assistant has a name of its own.`,
    },
    {
      title: msg`Shopping`,
      line: msg`Compare products, watch prices and limit what one purchase may cost.`,
    },
    {
      title: msg`Waiting on you`,
      line: msg`Bots remind you when they need your answer.`,
    },
  ],
  "0.1.8": [
    {
      title: msg`Live mode`,
      line: msg`Fixed: it now starts when you press Live.`,
    },
    {
      title: msg`Ask about my screen`,
      line: msg`Fixed: questions with a screenshot now go through.`,
      opens: "computer",
    },
    {
      title: msg`Google apps`,
      line: msg`Gmail, Calendar and Drive now connect from Integrations.`,
    },
  ],
  "0.1.7": [
    {
      title: msg`Live mode`,
      line: msg`Talk while a bot works your computer.`,
    },
    {
      title: msg`Better calls`,
      line: msg`Quicker replies, and you can talk over the bot.`,
      opens: "voice",
    },
    {
      title: msg`Your assistant`,
      line: msg`Every account has one, with its own look.`,
    },
    {
      title: msg`Linked tables`,
      line: msg`Choose where a bot records things.`,
      opens: "labs",
    },
    {
      title: msg`Off means off`,
      line: msg`Turning a routine off also stops what it was doing.`,
    },
  ],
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
