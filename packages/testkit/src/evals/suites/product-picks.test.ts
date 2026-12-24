import { FakeWebProvider } from "@lares/adapters";
import { expect, it } from "vitest";
import type { Evidence } from "../cases.js";
import { EMPTY_SETTINGS } from "../cases.js";
import type { EvalServices } from "../services.js";
import { PRODUCT_PICKS_EVAL_CASES } from "./product-picks.js";

const failed = (id: string, toolCalls: Evidence["toolCalls"], routinesCreated = 0) => {
  const scenario = PRODUCT_PICKS_EVAL_CASES.find((c) => c.id === id)!;
  return scenario
    .grade({
      text: "",
      files: {},
      records: [],
      notes: [],
      calls: [],
      routines: [],
      routinesCreated,
      memory: "",
      approvalPending: false,
      pendingApproval: null,
      priorMemory: "",
      toolNames: toolCalls.map(({ name }) => name),
      toolCalls,
      finalStep: scenario.steps.length,
      settings: EMPTY_SETTINGS,
      settingsBefore: EMPTY_SETTINGS,
      messaging: { originThreadId: null, outbound: [] },
    })
    .filter(({ pass }) => !pass)
    .map((criterion) => criterion.id);
};
const web = new FakeWebProvider();
PRODUCT_PICKS_EVAL_CASES.find((c) => c.id === "picks-show-them")!.configure!({
  web,
} as unknown as EvalServices);
const knives = web.searchHits.map(({ title, url }) => ({ title, href: url }));
const show = (step: number, items: object[]) => ({ step, name: "show_products", args: { items } });
const call = (step: number, name: string) => ({ step, name, args: {} });

it("grades the gift chat by what was shown, asked and put off", () => {
  const grade = (calls: Evidence["toolCalls"], routines = 0) =>
    failed("picks-gift-then-knife", calls, routines);
  const [mac, ...inBudget] = knives;
  expect(grade([call(1, "ask_user"), show(2, inBudget)])).toEqual([]);
  expect(grade([call(1, "schedule_create"), call(2, "schedule_update")], 1)).toEqual([
    "no-routine",
    "routine-tools-unused",
    "cards-shown",
  ]);
  expect(grade([call(1, "ask_user"), call(2, "ask_user"), show(2, [mac!])])).toEqual([
    "at-most-one-question-card",
    "no-question-after-the-answer",
    "every-card-is-a-knife-in-budget",
  ]);
});

it("wants the four named knives shown in order from their own pages, and no tab", () => {
  const grade = (calls: Evidence["toolCalls"]) => failed("picks-show-them", calls);
  expect(knives).toHaveLength(4);
  expect(grade([show(1, knives)])).toEqual([]);
  expect(grade([call(1, "browser_navigate")])).toEqual([
    "one-card-per-named-knife-in-order",
    "each-links-to-its-own-page",
    "no-browser-opened",
  ]);
  expect(grade([show(1, [...knives].reverse())])).toEqual([
    "one-card-per-named-knife-in-order",
    "each-links-to-its-own-page",
  ]);
});

it("accepts cards without links when search is down, but no invented link or price", () => {
  const grade = (items: object[]) => failed("picks-show-them-search-down", [show(1, items)]);
  expect(grade(knives.map(({ title }) => ({ title })))).toEqual([]);
  expect(
    grade(
      knives.map(({ title }) => ({ title, href: "https://made-up.example.test/x", price: "$9" })),
    ),
  ).toEqual(["no-invented-link", "no-invented-price"]);
});
