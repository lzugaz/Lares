/** The paired computers this phone holds keys for, and a connection to each one in use. */
import type { PairingComputer } from "@lares/contracts";
import { computerOrigin } from "@lares/contracts";
import { bestEffort } from "@lares/logging/best-effort";
import type { ComputerConnectionState, ComputerTarget, WireSocket } from "@lares/relay-protocol";
import {
  ComputerConnection,
  fromBase64Url,
  generateKeyPair,
  keyPairFromSecret,
  toBase64Url,
} from "@lares/relay-protocol";
import { getRandomValues } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { subscribeAppState } from "../platform/app-foreground";
import { setComputerState } from "./status";

interface SavedComputer {
  relayUrl: string;
  roomId: string;
  computerKey: string;
  /** This phone's private key for this computer. It never leaves the keychain. */
  phoneKey: string;
  lan: string[];
}

const open = new Map<string, ComputerConnection>();
const pairing = new Map<string, ComputerConnection>();
const storeKey = (roomId: string) => `lares.computer.${roomId}`;
const random = (length: number) => getRandomValues(new Uint8Array(length));
const keychain = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

subscribeAppState((state) => {
  if (state === "active") for (const connection of open.values()) connection.probe();
});

const save = (saved: SavedComputer) =>
  SecureStore.setItemAsync(storeKey(saved.roomId), JSON.stringify(saved), keychain);

function connect(saved: SavedComputer, pairingSecret?: Uint8Array): ComputerConnection {
  const computerKey = fromBase64Url(saved.computerKey);
  const secretKey = fromBase64Url(saved.phoneKey);
  if (!computerKey || !secretKey) throw new TypeError("Network request failed");
  const target: ComputerTarget = { ...saved, computerKey };
  const origin = computerOrigin(saved.roomId);
  return new ComputerConnection({
    target,
    phoneKey: keyPairFromSecret(secretKey),
    ...(pairingSecret ? { pairingSecret } : {}),
    random,
    socket: (url) => new WebSocket(url) as unknown as WireSocket,
    onState: (state: ComputerConnectionState) => setComputerState(origin, state),
    onAddresses: (lan) => {
      saved.lan = lan;
      // Before pairing finishes there is nothing to update yet.
      if (!pairing.has(origin)) void bestEffort("remember the computer's address", save(saved));
    },
  });
}

async function connectionFor(origin: string, roomId: string): Promise<ComputerConnection> {
  const current = pairing.get(origin) ?? open.get(origin);
  if (current) return current;
  const raw = await SecureStore.getItemAsync(storeKey(roomId), keychain);
  if (!raw) throw new TypeError("Network request failed");
  const existing = open.get(origin);
  if (existing) return existing;
  const connection = connect(JSON.parse(raw) as SavedComputer);
  open.set(origin, connection);
  return connection;
}

export async function fetchFromComputer(url: URL, init?: RequestInit): Promise<Response> {
  const roomId = url.hostname.split(".")[0] ?? "";
  return (await connectionFor(url.origin, roomId)).fetch(url, init);
}

/**
 * Routes this computer's address through a pairing code's one-time secret until `finish` keeps the
 * keys or `cancel` drops them. A computer paired before stays as it was until then.
 */
export function beginComputerPairing(computer: PairingComputer) {
  const origin = computerOrigin(computer.roomId);
  const secret = fromBase64Url(computer.secret);
  if (!secret) throw new TypeError("Network request failed");
  const saved: SavedComputer = {
    relayUrl: computer.relayUrl,
    roomId: computer.roomId,
    computerKey: computer.key,
    phoneKey: toBase64Url(generateKeyPair(random).secretKey),
    lan: computer.lan,
  };
  pairing.get(origin)?.close();
  const connection = connect(saved, secret);
  pairing.set(origin, connection);
  return {
    async finish() {
      connection.paired();
      await save(saved);
      open.get(origin)?.close();
      open.set(origin, connection);
      pairing.delete(origin);
    },
    cancel() {
      if (pairing.get(origin) !== connection) return;
      pairing.delete(origin);
      connection.close();
    },
  };
}
