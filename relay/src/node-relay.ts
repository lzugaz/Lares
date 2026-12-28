/**
 * The same room rules served from this machine, for tests and for trying the relay without an
 * account anywhere. It keeps nothing between runs and terminates no TLS.
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { MAX_WIRE_MESSAGE, RELAY_PATH } from "@lares/relay-protocol";
import { WebSocketServer } from "ws";
import type { JoinCount, RelaySocket, SocketMeta } from "./room.js";
import { Room } from "./room.js";

export interface NodeRelay {
  url: string;
  /** Every message forwarded, for tests that check what a relay can see. */
  seen: Uint8Array[];
  close(): Promise<void>;
}

export async function startNodeRelay(port = 0): Promise<NodeRelay> {
  const rooms = new Map<string, { room: Room; sockets: Set<RelaySocket>; stored: () => boolean }>();
  const seen: Uint8Array[] = [];
  const server = http.createServer((_request, response) => response.writeHead(404).end());
  const upgrades = new WebSocketServer({ noServer: true, maxPayload: MAX_WIRE_MESSAGE + 1024 });

  function roomFor(roomId: string) {
    let entry = rooms.get(roomId);
    if (entry) return entry;
    const sockets = new Set<RelaySocket>();
    let count: JoinCount | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let due = Number.POSITIVE_INFINITY;
    const room: Room = new Room({
      sockets: () => [...sockets],
      load: async () => count && { ...count },
      save: async (next) => {
        count = next;
      },
      forget: async () => {
        clearTimeout(timer);
        rooms.delete(roomId);
      },
      wakeAt: async (time) => {
        if (time >= due) return;
        clearTimeout(timer);
        due = time;
        timer = setTimeout(() => {
          due = Number.POSITIVE_INFINITY;
          void room.wake();
        }, time - Date.now());
        timer.unref();
      },
      now: () => Date.now(),
      random: (length) => new Uint8Array(randomBytes(length)),
    });
    entry = { room, sockets, stored: () => count !== undefined };
    rooms.set(roomId, entry);
    return entry;
  }

  server.on("upgrade", (request, stream, head) => {
    const match = RELAY_PATH.exec(request.url ?? "");
    if (!match) {
      stream.destroy();
      return;
    }
    upgrades.handleUpgrade(request, stream, head, (ws) => {
      const { room, sockets, stored } = roomFor(match[1]!);
      let meta: SocketMeta = { role: "gone" };
      const socket: RelaySocket = {
        send: (data) => ws.send(data),
        close: (code) => ws.close(code),
        get bufferedAmount() {
          return ws.bufferedAmount;
        },
        meta: () => meta,
        setMeta: (next) => {
          meta = next;
        },
      };
      sockets.add(socket);
      const role = match[2] === "computer" ? "computer" : "phone";
      const joined = room.join(socket, role, match[1]!);
      ws.on("message", (data: Buffer, binary) => {
        if (!binary && data.toString() === "ping") return ws.send("pong");
        if (binary) seen.push(new Uint8Array(data));
        void joined.then(() => room.message(socket, binary ? new Uint8Array(data) : String(data)));
      });
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        room.closed(socket);
        sockets.delete(socket);
        if (sockets.size === 0 && !stored()) rooms.delete(match[1]!);
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () =>
      new Promise((resolve) => {
        for (const client of upgrades.clients) client.terminate();
        server.close(() => resolve());
      }),
  };
}
