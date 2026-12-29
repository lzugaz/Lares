/**
 * Whether a server's address came from pairing with a computer or was typed in. Someone who
 * paired has no account, so a lost connection asks them to pair again instead of to sign in.
 */
import { computerRoomId, isPrivateNetworkHost } from "@lares/contracts";
import { bestEffort } from "@lares/logging/best-effort";
import * as SecureStore from "expo-secure-store";
import { usesCustomApiBase } from "./endpoint";

const KEY = "lares.server_pairing";
const MAX_REMEMBERED = 8;

/** Address to true when paired, false when typed; most recent last. */
let remembered = new Map<string, boolean>();
const listeners = new Set<() => void>();

async function read(): Promise<void> {
  const stored = await SecureStore.getItemAsync(KEY);
  remembered = new Map(JSON.parse(stored || "[]") as [string, boolean][]);
}

export async function loadServerPairings(): Promise<void> {
  await bestEffort("read how servers were added", read());
}

export function rememberServerPairing(apiBase: string, paired: boolean): void {
  remembered.delete(apiBase);
  remembered.set(apiBase, paired);
  const kept = [...remembered].slice(-MAX_REMEMBERED);
  remembered = new Map(kept);
  for (const listener of listeners) listener();
  void bestEffort(
    "remember how a server was added",
    SecureStore.setItemAsync(KEY, JSON.stringify(kept)),
  );
}

export function subscribeServerPairings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** An address added before this was remembered counts as paired when it is plain http. */
export function isPairedServer(apiBase: string): boolean {
  if (computerRoomId(apiBase)) return true;
  const known = remembered.get(apiBase);
  if (known !== undefined) return known;
  if (!usesCustomApiBase(apiBase) || !apiBase.startsWith("http://")) return false;
  return isPrivateNetworkHost(new URL(apiBase).hostname);
}
