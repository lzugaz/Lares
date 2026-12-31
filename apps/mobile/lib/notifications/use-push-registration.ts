import { bestEffort } from "@lares/logging/best-effort";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import {
  currentReadySessionGeneration,
  loadSessionToken,
  subscribeSessionGeneration,
} from "../api/session";
import { registerPushToken } from "./push";

/**
 * Registers this phone with whichever computer or account is signed in: at launch, right after
 * pairing or signing in, and again on return until it has worked (and after a person turns
 * notifications on in Settings).
 */
export function usePushRegistration(ready: boolean): void {
  const session = useSyncExternalStore(subscribeSessionGeneration, currentReadySessionGeneration);
  useEffect(() => {
    if (!ready) return;
    let registered = false;
    const register = () =>
      void bestEffort(
        "register for push",
        (async () => {
          // Signed out, there is nothing to register and no reason yet to ask permission.
          if (registered || !(await loadSessionToken())) return;
          registered = await registerPushToken();
        })(),
      );
    register();
    const appState = AppState.addEventListener("change", (state) => {
      if (state === "active") register();
    });
    return () => appState.remove();
  }, [ready, session]);
}
