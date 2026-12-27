/**
 * The Cloudflare entry: one Durable Object per room, its WebSockets hibernating between messages,
 * so a quiet room uses no compute. `ping` is answered by the platform without waking it.
 */

import { DurableObject } from "cloudflare:workers";
import { MAX_WIRE_MESSAGE, RELAY_CLOSE, RELAY_PATH } from "@lares/relay-protocol";
import type { JoinCount, RelaySocket, SocketMeta } from "./room.js";
import { Room } from "./room.js";

interface Env {
  ROOMS: DurableObjectNamespace<RelayRoom>;
}

export class RelayRoom extends DurableObject<Env> {
  private readonly adapters = new WeakMap<WebSocket, RelaySocket>();
  private readonly room: Room;
  private roomId = "";

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    ctx.blockConcurrencyWhile(async () => {
      this.roomId = (await ctx.storage.get<string>("room")) ?? "";
    });
    const state = () => this;
    this.room = new Room({
      get roomId() {
        return state().roomId;
      },
      sockets: () => ctx.getWebSockets().map((socket) => this.adapt(socket)),
      load: () => ctx.storage.get<JoinCount>("joins"),
      save: (count) => ctx.storage.put("joins", count),
      forget: async () => {
        await ctx.storage.deleteAlarm();
        await ctx.storage.deleteAll();
      },
      wakeAt: async (time) => {
        const current = await ctx.storage.getAlarm();
        if (current === null || current > time) await ctx.storage.setAlarm(time);
      },
      now: () => Date.now(),
      random: (length) => crypto.getRandomValues(new Uint8Array(length)),
    });
  }

  private adapt(socket: WebSocket): RelaySocket {
    let adapter = this.adapters.get(socket);
    if (!adapter) {
      adapter = {
        send: (data) => {
          try {
            socket.send(data);
          } catch {
            // Already closing; its close event follows.
          }
        },
        close: (code) => {
          try {
            socket.close(code);
          } catch {
            // Already closed.
          }
        },
        meta: () => (socket.deserializeAttachment() as SocketMeta | null) ?? { role: "gone" },
        setMeta: (meta) => socket.serializeAttachment(meta),
      };
      this.adapters.set(socket, adapter);
    }
    return adapter;
  }

  override async fetch(request: Request): Promise<Response> {
    const [, roomId = "", role = ""] = RELAY_PATH.exec(new URL(request.url).pathname) ?? [];
    if (this.roomId !== roomId) {
      this.roomId = roomId;
      await this.ctx.storage.put("room", roomId);
    }
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    const socket = this.adapt(server);
    socket.setMeta({ role: "gone" });
    await this.room.join(socket, role === "computer" ? "computer" : "phone");
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  override webSocketMessage(socket: WebSocket, data: string | ArrayBuffer) {
    this.room.message(
      this.adapt(socket),
      typeof data === "string" ? data : new Uint8Array(data.slice(0, MAX_WIRE_MESSAGE + 8)),
    );
  }

  override webSocketClose(socket: WebSocket) {
    this.room.closed(this.adapt(socket));
    try {
      socket.close(RELAY_CLOSE.rejected);
    } catch {
      // Already closed.
    }
  }

  override webSocketError(socket: WebSocket) {
    this.room.closed(this.adapt(socket));
  }

  override alarm() {
    return this.room.wake();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const match = RELAY_PATH.exec(new URL(request.url).pathname);
    if (!match) return new Response("Not found", { status: 404 });
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 });
    }
    return env.ROOMS.get(env.ROOMS.idFromName(match[1]!)).fetch(request);
  },
};
