import { describe, expect, it } from "vitest";
import type { MobileBot, MobileGroup } from "../api/mobile-types";
import { chatList, searchChats } from "./chat-list";

const bot = (id: string, at: string, extra: Partial<MobileBot> = {}) =>
  ({ id, name: id, lastMessageAt: at, pinned: false, ...extra }) as MobileBot;
const group = (id: string, at: string) =>
  ({ id, name: id, lastMessageAt: at, pinned: false }) as MobileGroup;

describe("chatList", () => {
  it("puts the assistant first, then pins, then bots and groups newest first", () => {
    const items = chatList([
      {
        bots: [
          bot("old", "2026-01-01"),
          bot("wick", "2025-01-01", { isAssistant: true }),
          bot("pinned", "2025-02-01", { pinned: true }),
          bot("gone", "2026-03-01", { archivedAt: "2026-03-02" }),
        ],
        groups: [group("team", "2026-02-01")],
      },
      { bots: [bot("elsewhere", "2026-01-15")], groups: [] },
    ]);
    expect(items.map((item) => item.chat.id)).toEqual([
      "wick",
      "pinned",
      "team",
      "elsewhere",
      "old",
    ]);
  });

  it("searches by name, ignoring case", () => {
    const items = chatList([{ bots: [bot("Scout", "1"), bot("Pip", "2")], groups: [] }]);
    expect(searchChats(items, "sco").map((item) => item.chat.id)).toEqual(["Scout"]);
  });
});
