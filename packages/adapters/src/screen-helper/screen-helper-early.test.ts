import { expect, it } from "vitest";
import type { HostScreenRunResult, HostScreenStep } from "../computers/screens/host-screen.js";
import { createEarlySteps, writtenItems } from "./screen-helper-early.js";

const OPEN = { kind: "open", app: "Mail" } as const;
const TYPE = { kind: "type", text: 'a "} ], {" b' } as const;
const WHOLE = JSON.stringify({ last: false, steps: [OPEN, TYPE, { kind: "key", key: "tab" }] });

function setup(options: { accept?: (step: HostScreenStep) => boolean } = {}) {
  const ran: HostScreenStep[] = [];
  let result: HostScreenRunResult = { completed: 1, front: "Mail" };
  const early = createEarlySteps({
    accept: (written) => {
      const step = written as HostScreenStep;
      return options.accept?.(step) === false ? null : step;
    },
    run: async (step) => {
      ran.push(step);
      return result;
    },
  });
  const settle = () => new Promise(setImmediate);
  return {
    early,
    ran,
    settle,
    fails: (next: HostScreenRunResult) => {
      result = next;
    },
  };
}

it("reads only closed items, however the text is cut", () => {
  let most = 0;
  for (let end = 0; end <= WHOLE.length; end += 1) {
    const { items } = writtenItems(WHOLE.slice(0, end), "steps")!;
    expect([OPEN, TYPE, { kind: "key", key: "tab" }].slice(0, items.length)).toEqual(items);
    most = Math.max(most, items.length);
  }
  expect(most).toBe(3);
  // Neither a name inside another value nor the word as a text is the list itself.
  expect(writtenItems('{"x":{"steps":[{"kind":"open"},{', "steps")).toEqual({
    items: [],
    more: false,
  });
  expect(writtenItems('{"steps":"[{},{"', "steps")?.items).toEqual([]);
});

it("starts a step once the next one has begun, and never the last", async () => {
  const { early, ran, settle } = setup();
  const upTo = (text: string) => WHOLE.slice(0, WHOLE.indexOf(text));
  early.written({ reply: 1, json: upTo(',{"kind":"type"') });
  await settle();
  expect(ran).toEqual([]);
  early.written({ reply: 1, json: upTo('"kind":"type"') });
  await settle();
  expect(ran).toEqual([OPEN]);
  early.written({ reply: 1, json: WHOLE });
  expect((await early.take()).steps).toEqual([OPEN, TYPE]);
  expect(ran).toEqual([OPEN, TYPE]);
  // Each is handed out once.
  expect((await early.take()).steps).toEqual([]);
});

it("runs nothing from the first step that may not run by itself", async () => {
  const { early, ran } = setup({ accept: (step) => step.kind !== "type" });
  early.written({ reply: 1, json: WHOLE });
  expect((await early.take()).steps).toEqual([OPEN]);
  expect(ran).toEqual([OPEN]);
});

it("runs nothing after a step that failed", async () => {
  const { early, ran, fails } = setup();
  fails({ completed: 0, missing: ["Mail"] });
  early.written({ reply: 1, json: WHOLE });
  expect(await early.take()).toMatchObject({ steps: [], failed: { missing: ["Mail"] } });
  expect(ran).toEqual([OPEN]);
});

it("keeps what a lost reply ran on record and starts nothing from the one after it", async () => {
  const { early, ran, settle } = setup();
  early.written({ reply: 1, json: WHOLE.slice(0, WHOLE.indexOf('"kind":"type"')) });
  await settle();
  early.written({ reply: 2, json: WHOLE });
  expect((await early.take()).steps).toEqual([OPEN]);
  expect(ran).toEqual([OPEN]);
  early.stop();
  early.written({ reply: 3, json: WHOLE });
  expect((await early.take()).steps).toEqual([]);
});
