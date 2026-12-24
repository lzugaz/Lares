import type { PrismaClient } from "@lares/db";
import { describe, expect, it } from "vitest";
import { selectBuiltinToolsForRun } from "../runs/tools/run-tool-selection.js";
import { isPersonalAssistant, shoppingStatus } from "./shopping-status.js";
import { SHOPPING_STATUS } from "./shopping-status.tool-definition.js";

const prisma = {
  spendingLimit: {
    findUnique: async () => ({
      amount: 20_000,
      currency: "usd",
      period: "month",
      startsAt: new Date("2026-01-01T00:00:00Z"),
    }),
  },
  purchaseLimit: { findUnique: async () => ({ amount: 5_000, currency: "usd" }) },
  user: { findUnique: async () => ({ timezone: "UTC" }) },
  payment: {
    aggregate: async () => ({ _sum: { amount: 4_250 } }),
    findMany: async () => [
      {
        id: "p1",
        site: "shop.example.com",
        amount: 4_250,
        currency: "usd",
        botId: "b1",
        createdAt: new Date("2026-02-02T00:00:00Z"),
      },
    ],
    findFirst: async () => null,
  },
  vaultCredential: { findFirst: async () => null },
  paymentWallet: { findFirst: async () => null },
  bot: { findMany: async () => [{ id: "b1", name: "Assistant" }] },
  routine: {
    findMany: async () => [
      {
        name: "Price: Trail tumbler",
        active: false,
        watch: { kind: "price", url: "https://shop.example.com/p", everyMinutes: 360, target: 20 },
        watchState: null,
      },
    ],
  },
} as unknown as PrismaClient;

describe("shopping status", () => {
  it("reports limits, what counts against them, payments and price watches", async () => {
    await expect(shoppingStatus(prisma, { userId: "u1", spaceId: "s1" })).resolves.toEqual({
      per_purchase_limit: "50.00 USD",
      total_limit: {
        amount: "200.00 USD",
        resets: "month",
        counted: "42.50 USD",
        left: "157.50 USD",
      },
      recent_payments: [
        {
          date: "2026-02-02T00:00:00.000Z",
          shop: "shop.example.com",
          amount: "42.50 USD",
          bot: "Assistant",
        },
      ],
      price_watches: [
        {
          name: "Price: Trail tumbler",
          on: false,
          url: "https://shop.example.com/p",
          target: 20,
          currency: undefined,
          price: null,
          previous_price: null,
        },
      ],
    });
  });

  it("knows the member's own assistant from other bots", async () => {
    const roster = {
      accountAssistant: { findUnique: async () => ({ botId: "b1" }) },
    } as unknown as PrismaClient;
    const asked = [
      isPersonalAssistant(roster, "u1", { id: "b1", userId: "u1" }),
      isPersonalAssistant(roster, "u1", { id: "b2", userId: "u1" }),
      isPersonalAssistant(roster, "u2", { id: "b1", userId: "u1" }),
    ];
    await expect(Promise.all(asked)).resolves.toEqual([true, false, false]);
  });

  it("is offered to the personal assistant only", () => {
    const offered = (personalAssistant: boolean) =>
      selectBuiltinToolsForRun({
        trigger: "user",
        groupId: null,
        messagingChannelRun: false,
        graphicalToolsAllowed: false,
        computerScreenshotAllowed: false,
        semanticMemoryEnabled: false,
        personalAssistant,
      }).some((tool) => tool.name === SHOPPING_STATUS);
    expect([offered(true), offered(false)]).toEqual([true, false]);
  });
});
