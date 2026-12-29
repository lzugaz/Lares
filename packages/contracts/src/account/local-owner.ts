/**
 * The placeholder account of a stack the desktop app runs on one computer. Its address is not a
 * mailbox (`.invalid` never resolves) and nobody chose its name, so no screen shows either.
 */
export const LOCAL_OWNER_EMAIL = "owner@local.invalid";
export const LOCAL_OWNER_NAME = "Owner";

/** The address to show for an account: none for the placeholder. */
export function visibleEmail(email: string | null | undefined): string {
  return email === LOCAL_OWNER_EMAIL ? "" : (email ?? "");
}
