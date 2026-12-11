import type { AuthCapabilities } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useEffect, useState } from "react";
import { loadAuthCapabilities } from "./load-auth-capabilities";

export type { AuthCapabilities } from "@rakazo/contracts";

let capabilitiesRequest: Promise<AuthCapabilities> | undefined;
let knownLocalOwner = false;

/**
 * True on a stack the desktop app runs on this computer: its one owner is signed in by the app,
 * so no account, sign-out, invitation or plan is shown. False until the server has said so.
 */
export function useLocalOwner(): boolean {
  const [localOwner, setLocalOwner] = useState(knownLocalOwner);
  useEffect(() => {
    let active = true;
    void bestEffort("read the local-owner capability", fetchAuthCapabilities()).then(
      (capabilities) => {
        if (active && capabilities) setLocalOwner(capabilities.localOwner === true);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return localOwner;
}

export function fetchAuthCapabilities(): Promise<AuthCapabilities> {
  // Auth can briefly remount during session refresh; the gate uses the same deployment lookup.
  capabilitiesRequest ??= loadAuthCapabilities().then(
    (capabilities) => {
      knownLocalOwner = capabilities.localOwner === true;
      if (
        (capabilities.registrationOpen !== undefined && !knownLocalOwner) ||
        (capabilities.sso && capabilities.sso.availability !== "available")
      ) {
        capabilitiesRequest = undefined;
      }
      return capabilities;
    },
    (error: unknown) => {
      capabilitiesRequest = undefined;
      throw error;
    },
  );
  return capabilitiesRequest;
}
