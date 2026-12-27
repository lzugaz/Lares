import type { LucideIcon } from "lucide-react";
import {
  Briefcase,
  Coins,
  GitPullRequest,
  GraduationCap,
  Hammer,
  House,
  Inbox,
  LayoutTemplate,
  Megaphone,
  Search,
  Sun,
  Telescope,
  Users,
} from "lucide-react";

const BOT_TEMPLATE_ICONS: Record<string, LucideIcon> = {
  "morning-briefing": Sun,
  "inbox-triage": Inbox,
  "pr-reviewer": GitPullRequest,
  "topic-watch": Telescope,
};

const BOT_TEAM_ICONS: Record<string, LucideIcon> = {
  fama: Megaphone,
  vulcan: Hammer,
  argus: Search,
  moneta: Coins,
  minerva: GraduationCap,
  janus: Briefcase,
  vesta: House,
};

export const botTemplateIcon = (id: string): LucideIcon => BOT_TEMPLATE_ICONS[id] ?? LayoutTemplate;

/** A team added to the website later shows the plain team icon. */
export const botTeamIcon = (id: string): LucideIcon => BOT_TEAM_ICONS[id] ?? Users;
