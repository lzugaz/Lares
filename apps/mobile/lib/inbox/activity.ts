import { formatRelativeTime } from "@lares/i18n/activity";
import { dateLocaleForUi } from "../i18n/i18n";

/** Relative time in the app's date locale. */
export function formatActivityRelativeTime(iso: string, now = new Date()): string {
  return formatRelativeTime(iso, dateLocaleForUi(), now);
}
