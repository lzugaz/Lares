import { getGlobalBroadcastChannel } from "better-auth/client";

/**
 * The last signed-in user a tab confirmed. Signing in elsewhere sends no Better Auth message,
 * so other tabs learn of a new account from this key's storage event.
 */
export const SIGNED_IN_USER_KEY = "lares.signedInUser";

/** Which signed-in user this page's calls belong to; `endSignedOut` drops the call under way. */
export function createCallIdentity(endSignedOut: () => void) {
  /** The signed-in user this page belongs to; undefined until the session first resolves. */
  let identity: string | null | undefined;
  /** Other tabs' sign-outs and account changes are watched once a user is signed in. */
  let watchingOtherTabs = false;
  /** The page is being left for a new session: an answer arriving before it unloads starts nothing. */
  let leaving = false;
  /** Set once the session changed under this page; a pending sign-out then reloads instead. */
  let changedHere = false;

  /**
   * The session changed under this page: end the call here, then load a fresh page so nothing
   * from the old session, such as a pending call start or a queued request, survives.
   */
  function reloadForNewSession(): void {
    endSignedOut();
    // A sign-out still waiting to send must not send it with the new session's cookie.
    changedHere = true;
    // Already leaving, for example signing out: that page load is fresh too.
    if (leaving) return;
    leaving = true;
    window.location.reload();
  }

  /**
   * Another tab signed out or confirmed another user: this tab's session lookup may stall or
   * still report the old user, so reload before anything runs with the other session's cookie.
   */
  function watchOtherTabs(): void {
    if (watchingOtherTabs) return;
    watchingOtherTabs = true;
    getGlobalBroadcastChannel().subscribe((message) => {
      if (message.data?.trigger === "signout" && typeof identity === "string")
        reloadForNewSession();
    });
    window.addEventListener("storage", (event) => {
      if (event.key !== SIGNED_IN_USER_KEY || typeof identity !== "string") return;
      if (event.newValue !== identity) reloadForNewSession();
    });
  }

  function publish(userId: string | null): void {
    try {
      if (userId === null) localStorage.removeItem(SIGNED_IN_USER_KEY);
      else localStorage.setItem(SIGNED_IN_USER_KEY, userId);
    } catch {
      // No storage (private mode, tests): other tabs still see sign-outs from Better Auth.
    }
  }

  return {
    /** The page is being left for a new session: nothing more may be sent for the old one. */
    isLeaving: () => leaving,
    leave: () => {
      leaving = true;
    },
    changedUnderPage: () => changedHere,
    /** A call belongs to the signed-in user: when that user changes, the page reloads. */
    sync: (userId: string | null): void => {
      const previous = identity;
      if (previous === userId) return;
      identity = userId;
      publish(userId);
      if (typeof previous === "string") reloadForNewSession();
      else if (userId !== null) watchOtherTabs();
    },
    /** This page signed out and leaves on its own: other tabs reload, this one does not. */
    forget: (): void => {
      identity = null;
      publish(null);
    },
  };
}
