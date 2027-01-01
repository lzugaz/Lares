/**
 * Everything a paired phone may ask its computer for through the encrypted channel. It is the list
 * of what the phone app calls, not what the server offers: a new call from the app is added here
 * (`apps/mobile/lib/computer/relay-routes.test.ts` fails until it is). Nothing else is forwarded,
 * whoever asks, so the channel is never a general proxy into the computer.
 */
export const PHONE_RPC_PROCEDURES: readonly string[] = `
health
aiConsent/allow aiConsent/decline aiConsent/revoke aiConsent/status analytics/screen
artifacts/create artifacts/get artifacts/getById artifacts/listSpace artifacts/listVersions
artifacts/remove billing/status bootstrap bots/create bots/list bots/restoreInstructions
bots/revealWebhookSecret bots/update capabilities/sourcePresets cloudComputers/size/get
computer/boot computer/release computer/status connections/accountForm connections/catalog
connections/complete connections/connectAccount connections/list groups/create groups/list
links/favicon marketplace/catalog mcp/assignments/approve mcp/assignments/dismiss me
models/list models/organizationConnections/available notifications/registerPush notifications/subscribe
notifications/subscribeCalls notifications/unregisterPush onboarding/appConnected onboarding/choose onboarding/dismissFocus
onboarding/firstBot onboarding/start organizations/list organizations/members/list
pageReviews/image pageReviews/saveState pages/ask pages/followSource pages/get pages/readSource
pages/remove pages/rename phoneCalls/end phoneCalls/say phoneCalls/transcript
preferences/adoptTimezone preferences/update spaces/list threads/answer threads/answerToolQuestion
threads/get threads/head threads/markRead threads/markUnread threads/messages threads/react
threads/retry threads/send threads/sendWithRoutines threads/skipImage threads/stopHelper
threads/subscribe trustedLinkSites/list trustedLinkSites/remove trustedLinkSites/trust
vault/import voice/status
`
  .trim()
  .split(/\s+/);

export const PAIRING_EXCHANGE_PATH = "/api/auth/phone-pairing/exchange";

const ROUTES = new Map<string, readonly string[]>([
  ...PHONE_RPC_PROCEDURES.map((name) => [`/rpc/${name}`, ["POST"]] as const),
  ["/api/auth/capabilities", ["GET"]],
  ["/api/auth/get-session", ["GET"]],
  ["/api/auth/account-security", ["GET"]],
  ["/api/auth/sign-out", ["POST"]],
  ["/api/auth/update-user", ["POST"]],
  ["/api/auth/change-password", ["POST"]],
  ["/api/auth/delete-user", ["POST"]],
  ["/api/auth/request-account-deletion", ["POST"]],
  ["/api/auth/request-identity-code", ["POST"]],
  ["/api/auth/confirm-identity", ["POST"]],
  [PAIRING_EXCHANGE_PATH, ["POST"]],
  ["/api/voice/transcribe", ["POST"]],
  ["/api/v1/assets/mermaid.js", ["GET"]],
  ["/api/v1/assets/page-runtime.js", ["GET"]],
]);

/** What a phone still pairing may reach: enough to be given a session, and nothing else. */
const PAIRING_ROUTES: ReadonlySet<string> = new Set(["/rpc/health", PAIRING_EXCHANGE_PATH]);

/**
 * `path` must be exactly a listed path, with no query: comparing the text itself leaves no
 * encoding, dot segment, second slash or host for a later parser to read differently.
 */
export function isPhoneRoute(method: string, path: string, pairing: boolean): boolean {
  if (pairing && !PAIRING_ROUTES.has(path)) return false;
  return ROUTES.get(path)?.includes(method) === true;
}
