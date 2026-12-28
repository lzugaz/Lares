import { OFFICIAL_REPO_URL } from "../deployment/self-update.js";

/**
 * A new GitHub issue for reporting a bot's reply. It takes no message: issues are public, so
 * nothing from the chat goes into the address and the person pastes what they choose.
 */
export function reportReplyUrl(hint: string): string {
  const query = [
    ["title", "Report: a bot's reply"],
    ["body", `${hint}\n\n`],
  ]
    .map(([key, value]) => `${key}=${encodeURIComponent(value!)}`)
    .join("&");
  return `${OFFICIAL_REPO_URL}/issues/new?${query}`;
}
