import { roomIdFor, roomPublicKey, signRoomChallenge } from "@lares/relay-protocol";
import { describe, expect, it } from "vitest";
import type { JoinCount, RelaySocket, SocketMeta } from "./room.js";
import { LIMITS, Room } from "./room.js";

const secret = new Uint8Array(32).fill(7);
const roomId = roomIdFor(roomPublicKey(secret));

function setup() {
  const sockets: ReturnType<typeof socket>[] = [];
  let now = 1_000;
  let count: JoinCount | undefined;
  let next = 1;
  let forgotten = false;
  const writes: string[] = [];
  const room = new Room({
    sockets: () => sockets,
    load: async () => count,
    save: async (value) => {
      writes.push("save");
      count = value;
    },
    forget: async () => {
      forgotten = true;
    },
    wakeAt: async () => {
      writes.push("alarm");
    },
    now: () => now,
    random: (length) => new Uint8Array(length).fill(next++),
  });
  function socket() {
    let meta: SocketMeta = { role: "gone" };
    const fake = {
      sent: [] as (string | Uint8Array)[],
      code: 0,
      send(data: string | Uint8Array) {
        fake.sent.push(data);
      },
      close(code: number) {
        fake.code = code;
      },
      meta: () => meta,
      setMeta(value: SocketMeta) {
        meta = value;
      },
    };
    return fake satisfies RelaySocket;
  }
  const join = async (kind: "computer" | "phone") => {
    const joined = socket();
    sockets.push(joined);
    await room.join(joined, kind, roomId);
    return joined;
  };
  const owner = async (key = secret) => {
    const computer = await join("computer");
    const { nonce } = JSON.parse(computer.sent[0] as string);
    room.message(computer, JSON.stringify(signRoomChallenge(key, roomId, nonce)));
    return computer;
  };
  return {
    room,
    sockets,
    join,
    owner,
    advance: (ms: number) => {
      now += ms;
    },
    forgotten: () => forgotten,
    writes,
  };
}

describe("relay room", () => {
  it("lets only the holder of the room key be the computer", async () => {
    const t = setup();
    const computer = await t.owner();
    const intruder = await t.owner(new Uint8Array(32).fill(8));
    expect(intruder.code).toBe(4401);
    expect(computer.code).toBe(0);
    const unsigned = await t.join("computer");
    t.room.message(unsigned, new Uint8Array(16));
    expect(unsigned.code).toBe(4401);
  });

  it("passes messages only between the computer and the phone they belong to", async () => {
    const t = setup();
    const computer = await t.owner();
    const phone = await t.join("phone");
    const other = await t.join("phone");
    t.room.message(phone, new Uint8Array([1, 2]));
    const framed = computer.sent.at(-1) as Uint8Array;
    expect([...framed.slice(4)]).toEqual([1, 2]);
    t.room.message(computer, new Uint8Array([...framed.slice(0, 4), 3]));
    expect(phone.sent).toEqual([new Uint8Array([3])]);
    expect(other.sent).toEqual([]);
  });

  it("turns phones away while the computer is gone, and drops them when it leaves", async () => {
    const t = setup();
    expect((await t.join("phone")).code).toBe(4404);
    const computer = await t.owner();
    const phone = await t.join("phone");
    t.room.closed(computer);
    expect(phone.code).toBe(4404);
  });

  it("writes nothing for a phone that finds no computer", async () => {
    const t = setup();
    for (let i = 0; i <= LIMITS.phoneJoins; i++) {
      expect((await t.join("phone")).code).toBe(4404);
    }
    expect(t.writes).toEqual([]);
  });

  it("limits phones, message size and connection attempts", async () => {
    const t = setup();
    await t.owner();
    const phones = [];
    for (let i = 0; i <= LIMITS.phones; i++) phones.push(await t.join("phone"));
    expect(phones.at(-1)!.code).toBe(4429);
    t.room.message(phones[0]!, new Uint8Array(100_000));
    expect(phones[0]!.code).toBe(1009);
    for (let i = 0; i < LIMITS.phoneJoins; i++) t.room.closed(await t.join("phone"));
    expect((await t.join("phone")).code).toBe(4429);
  });

  it("closes a computer that never signs and forgets an empty room", async () => {
    const t = setup();
    const silent = await t.join("computer");
    t.advance(LIMITS.authMs);
    await t.room.wake();
    expect(silent.code).toBe(4401);
    expect(t.forgotten()).toBe(true);
  });
});
