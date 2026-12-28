/** Whether a relay answers at all: a computer's first message from it is the challenge to sign. */
import { randomBytes } from "node:crypto";

const REACH_TIMEOUT_MS = 8_000;

export function relayReachable(relayUrl: string, timeoutMs = REACH_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    // A room of its own, never signed for, so asking cannot disturb this computer's room.
    const socket = new WebSocket(
      `${relayUrl}/v1/rooms/${randomBytes(20).toString("hex")}/computer`,
    );
    const done = (reachable: boolean) => {
      clearTimeout(timer);
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.close();
      resolve(reachable);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.onmessage = ({ data }) => done(String(data).includes('"challenge"'));
    socket.onerror = () => done(false);
    socket.onclose = () => done(false);
  });
}
