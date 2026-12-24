import type { AccountKind, AccountPreset } from "@lares/contracts";
import { OTHER_ACCOUNT_PRESET } from "@lares/contracts";

export interface MailServer {
  host: string;
  port: number;
}

interface EmailPreset extends AccountPreset {
  imap?: MailServer;
  smtp?: MailServer;
}

interface CalendarPreset extends AccountPreset {
  url?: string;
}

const GMAIL = ["gmail.com", "googlemail.com"];
const MICROSOFT = ["outlook.com", "hotmail.com", "live.com", "msn.com"];
const ICLOUD = ["icloud.com", "me.com", "mac.com"];
const YAHOO = ["yahoo.com", "ymail.com"];
const FASTMAIL = ["fastmail.com", "fastmail.fm"];

const APPLE_HELP = "https://support.apple.com/102654";
const YAHOO_HELP = "https://help.yahoo.com/kb/SLN15241.html";
const FASTMAIL_HELP = "https://www.fastmail.help/hc/en-us/articles/360058752854";
const OTHER = { id: OTHER_ACCOUNT_PRESET, name: "", domains: [] };

export const EMAIL_PRESETS: readonly EmailPreset[] = [
  {
    id: "gmail",
    name: "Gmail",
    domains: GMAIL,
    passwordUrl: "https://myaccount.google.com/apppasswords",
    passwordHelpUrl: "https://support.google.com/accounts/answer/185833",
    imap: { host: "imap.gmail.com", port: 993 },
    smtp: { host: "smtp.gmail.com", port: 465 },
  },
  // Microsoft stopped accepting passwords, app passwords included, for mail programs.
  { id: "outlook", name: "Outlook", domains: MICROSOFT, unsupported: "microsoft_mail" },
  {
    id: "icloud",
    name: "iCloud",
    domains: ICLOUD,
    passwordHelpUrl: APPLE_HELP,
    imap: { host: "imap.mail.me.com", port: 993 },
    smtp: { host: "smtp.mail.me.com", port: 587 },
  },
  {
    id: "yahoo",
    name: "Yahoo",
    domains: YAHOO,
    passwordHelpUrl: YAHOO_HELP,
    imap: { host: "imap.mail.yahoo.com", port: 993 },
    smtp: { host: "smtp.mail.yahoo.com", port: 465 },
  },
  {
    id: "fastmail",
    name: "Fastmail",
    domains: FASTMAIL,
    passwordHelpUrl: FASTMAIL_HELP,
    imap: { host: "imap.fastmail.com", port: 993 },
    smtp: { host: "smtp.fastmail.com", port: 465 },
  },
  OTHER,
];

export const CALENDAR_PRESETS: readonly CalendarPreset[] = [
  {
    id: "icloud",
    name: "iCloud",
    domains: ICLOUD,
    passwordHelpUrl: APPLE_HELP,
    url: "https://caldav.icloud.com",
  },
  {
    id: "fastmail",
    name: "Fastmail",
    domains: FASTMAIL,
    passwordHelpUrl: FASTMAIL_HELP,
    url: "https://caldav.fastmail.com",
  },
  {
    id: "yahoo",
    name: "Yahoo",
    domains: YAHOO,
    passwordHelpUrl: YAHOO_HELP,
    url: "https://caldav.calendar.yahoo.com",
  },
  { id: "gmail", name: "Google", domains: GMAIL, unsupported: "google_calendar" },
  { id: "outlook", name: "Outlook", domains: MICROSOFT, unsupported: "microsoft_calendar" },
  OTHER,
];

/** What a client may show: the server addresses stay here. */
export function accountForm(kind: AccountKind): { kind: AccountKind; presets: AccountPreset[] } {
  const presets: readonly AccountPreset[] = kind === "email" ? EMAIL_PRESETS : CALENDAR_PRESETS;
  return {
    kind,
    presets: presets.map(({ id, name, domains, passwordUrl, passwordHelpUrl, unsupported }) => ({
      id,
      name,
      domains,
      ...(passwordUrl ? { passwordUrl } : {}),
      ...(passwordHelpUrl ? { passwordHelpUrl } : {}),
      ...(unsupported ? { unsupported } : {}),
    })),
  };
}
