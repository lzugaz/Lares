import { describe, expect, it } from "vitest";
import { groupBotsForSidebar, reorderBotTo } from "./bot-sections.js";

const sections = [
  { id: "work", name: "Work" },
  { id: "home", name: "Home" },
];

describe("groupBotsForSidebar", () => {
  it("labels only built-in groups and preserves keys and the heading-free list", () => {
    const labels = { pinned: "Angeheftet", unassigned: "Nicht zugewiesen" };
    const bots = [
      { id: "pin", pinned: true, sectionId: null },
      { id: "loose", pinned: false, sectionId: null },
    ];
    expect(
      groupBotsForSidebar(bots, [{ id: "custom", name: "Pinned" }], {
        labels,
        includeEmptySections: true,
      }).map(({ key, title }) => [key, title]),
    ).toEqual([
      ["pinned", labels.pinned],
      ["section:custom", "Pinned"],
      ["unassigned", labels.unassigned],
    ]);
    expect(groupBotsForSidebar([bots[1]!], [], { labels })[0]?.title).toBeNull();
  });
  it("keeps pinned bots in one top-level group without duplicating them", () => {
    const groups = groupBotsForSidebar(
      [
        { id: "pinned", pinned: true, sectionId: "home" },
        { id: "work", pinned: false, sectionId: "work" },
        { id: "home", pinned: false, sectionId: "home" },
        { id: "loose", pinned: false, sectionId: null },
      ],
      sections,
    );

    expect(groups.map((group) => [group.title, group.bots.map((bot) => bot.id)])).toEqual([
      ["Pinned", ["pinned"]],
      ["Work", ["work"]],
      ["Home", ["home"]],
      ["Unassigned", ["loose"]],
    ]);
  });

  it("treats bots pointing at an unavailable section as unassigned", () => {
    const groups = groupBotsForSidebar(
      [{ id: "orphan", pinned: false, sectionId: "missing" }],
      sections,
    );
    expect(groups).toEqual([
      {
        key: "unassigned",
        title: "Unassigned",
        bots: [{ id: "orphan", pinned: false, sectionId: "missing" }],
      },
    ]);
  });

  it("does not add a heading before sections or pins exist", () => {
    const groups = groupBotsForSidebar([{ id: "first", pinned: false, sectionId: null }], []);
    expect(groups[0]?.title).toBeNull();
  });
});

describe("newest first", () => {
  const chat = (id: string, lastMessageAt?: string, where = {}) => ({
    id,
    pinned: false,
    sectionId: null as string | null,
    updatedAt: "2026-06-01T00:00:00.000Z",
    lastMessageAt,
    ...where,
  });

  it("orders every list by its newest message and leaves the lists where they are", () => {
    const groups = groupBotsForSidebar(
      [
        chat("old", "2026-01-01T00:00:00.000Z"),
        chat("new", "2026-03-01T00:00:00.000Z"),
        chat("home", "2026-05-01T00:00:00.000Z", { sectionId: "home" }),
        chat("work-old", "2026-01-01T00:00:00.000Z", { sectionId: "work" }),
        chat("work-new", "2026-02-01T00:00:00.000Z", { sectionId: "work" }),
        chat("pin-old", "2026-01-01T00:00:00.000Z", { pinned: true }),
        chat("pin-new", "2026-02-01T00:00:00.000Z", { pinned: true }),
        chat("wick", "2026-01-01T00:00:00.000Z", { isAssistant: true }),
      ],
      sections,
    );
    expect(groups.map((group) => [group.key, group.bots.map((bot) => bot.id)])).toEqual([
      ["pinned", ["pin-new", "pin-old"]],
      ["assistant", ["wick"]],
      ["section:work", ["work-new", "work-old"]],
      ["section:home", ["home"]],
      ["unassigned", ["new", "old"]],
    ]);
  });

  it("falls back to updatedAt from an older server, and keeps the given order on a tie", () => {
    const listed = groupBotsForSidebar(
      [chat("b", "2026-06-01T00:00:00.000Z"), chat("a"), chat("c", "2026-07-01T00:00:00.000Z")],
      [],
    );
    expect(listed[0]?.bots.map((bot) => bot.id)).toEqual(["c", "b", "a"]);
  });
});

describe("reorderBotTo", () => {
  const bots = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("moves a bot to the target bot's position in either direction", () => {
    expect(reorderBotTo(bots, "a", "c").map((bot) => bot.id)).toEqual(["b", "c", "a"]);
    expect(reorderBotTo(bots, "c", "a").map((bot) => bot.id)).toEqual(["c", "a", "b"]);
  });

  it("places a bot on the requested side regardless of its original direction", () => {
    const reordered = reorderBotTo(bots, "a", "c", "before");
    expect(reordered.map((bot) => bot.id)).toEqual(["b", "a", "c"]);
    expect(reorderBotTo(reordered, "a", "c", "before")).toBe(reordered);
  });

  it("leaves the list alone when either bot is missing or unchanged", () => {
    expect(reorderBotTo(bots, "a", "missing")).toBe(bots);
    expect(reorderBotTo(bots, "a", "a")).toBe(bots);
  });
});

describe("the personal assistant", () => {
  it("is not moved, nor passed, by a reorder", () => {
    const bots = [{ id: "mine", isAssistant: true }, { id: "a" }, { id: "b" }];
    expect(reorderBotTo(bots, "b", "mine")).toBe(bots);
    expect(reorderBotTo(bots, "mine", "b")).toBe(bots);
    expect(reorderBotTo(bots, "b", "mine", "after").map((bot) => bot.id)).toEqual([
      "mine",
      "b",
      "a",
    ]);
  });

  const bot = (id: string, isAssistant = false) => ({
    id,
    pinned: false,
    sectionId: null as string | null,
    isAssistant,
  });

  it("has a heading of its own, and so do the bots after it", () => {
    const groups = (bots: ReturnType<typeof bot>[]) =>
      groupBotsForSidebar(bots, []).map(({ title, bots: listed }) => [title, listed.length]);
    expect(groups([bot("mine", true), bot("scout"), bot("ada")])).toEqual([
      ["Personal assistant", 1],
      ["Bots", 2],
    ]);
    expect(groups([bot("mine", true)])).toEqual([["Personal assistant", 1]]);
    expect(groups([bot("scout")])).toEqual([[null, 1]]);
  });

  it("sits above the sections unless the person filed it", () => {
    const sections = [{ id: "work", name: "Work" }];
    const filed = { ...bot("scout"), sectionId: "work" };
    const keys = (bots: ReturnType<typeof bot>[]) =>
      groupBotsForSidebar(bots, sections).map((group) => group.key);
    expect(keys([filed, bot("mine", true)])).toEqual(["assistant", "section:work"]);
    expect(keys([filed, { ...bot("mine", true), sectionId: "work" }])).toEqual(["section:work"]);
  });
});
