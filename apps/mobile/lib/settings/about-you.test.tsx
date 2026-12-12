// @vitest-environment jsdom
import type { AboutMe } from "@lares/contracts";
import { flush } from "@lares/core/test-async";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../query/query";
import type { AboutYouEntry } from "./about-you";
import { aboutYouSections, useAboutYou, useAboutYouEntrySave } from "./about-you";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../api/api", () => ({
  currentApiBase: () => "https://app.example.test",
  selectedSpaceId: () => "space-1",
  captureApiRequestContext: async () => ({
    apiBase: "https://app.example.test",
    sessionGeneration: 1,
    headers: { "x-lares-space-id": "space-1" },
  }),
  rpc: (method: string, input: unknown) => mocks.rpc(method, input),
}));
vi.mock("../api/session", () => ({ currentSessionGeneration: () => 1 }));

const about: AboutMe = {
  location: "Lisbon",
  profile: { revision: 2, entries: [{ line: 0, text: "Prefers metric units" }] },
  bots: [
    {
      spaceId: "space-1",
      spaceName: "Home",
      botId: "bot-1",
      botName: "Scout",
      documents: [
        { id: "doc-1", revision: 4, archived: true, entries: [{ line: 1, text: "Has a dog" }] },
      ],
    },
    { spaceId: "space-2", spaceName: "Work", botId: "bot-2", botName: "Quiet", documents: [] },
  ],
};

it("lists the shared profile first, then each bot's memory, and skips bots with none", () => {
  expect(aboutYouSections(about)).toEqual([
    {
      key: "shared",
      bot: null,
      rows: [
        { key: "location", entry: { kind: "location", text: "Lisbon" } },
        {
          key: "2-0",
          entry: { kind: "fact", text: "Prefers metric units", revision: 2, line: 0 },
        },
      ],
    },
    {
      key: "bot-1",
      bot: { name: "Scout", space: "Home" },
      rows: [
        {
          key: "doc-1-4-1",
          archived: true,
          entry: { kind: "fact", text: "Has a dog", documentId: "doc-1", revision: 4, line: 1 },
        },
      ],
    },
  ]);
  expect(
    aboutYouSections({ ...about, location: null, profile: { revision: 0, entries: [] } }),
  ).toHaveLength(1);
});

let container: HTMLDivElement;
let root: Root;
let screen: ReturnType<typeof useAboutYou>;
let entrySave: ReturnType<typeof useAboutYouEntrySave>;
const onSaved = vi.fn();
const onConflict = vi.fn();
let entry: AboutYouEntry;
function Screen() {
  screen = useAboutYou();
  entrySave = useAboutYouEntrySave({ entry, onSaved, onConflict });
  return null;
}
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient.clear();
  mocks.rpc
    .mockReset()
    .mockImplementation(async (method: string) =>
      method === "aboutMe/read" ? about : { ok: true },
    );
  onSaved.mockReset();
  onConflict.mockReset();
  entry = { kind: "fact", text: "Has a dog", documentId: "doc-1", revision: 4, line: 1 };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Screen />));
  await act(flush);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const run = async (action: () => void) => {
  await act(async () => action());
  await act(flush);
};

it("reads what the bots know and forgets all of it, reading again afterwards", async () => {
  expect(screen.about).toEqual(about);
  await run(() => screen.forget.run(undefined));
  expect(mocks.rpc).toHaveBeenCalledWith("aboutMe/forgetAll", undefined);
  expect(mocks.rpc.mock.calls.filter(([method]) => method === "aboutMe/read")).toHaveLength(2);
});

it("edits and deletes an entry against the revision it was read at", async () => {
  await run(() => entrySave.run("Has two dogs"));
  expect(mocks.rpc).toHaveBeenCalledWith("aboutMe/edit", {
    documentId: "doc-1",
    revision: 4,
    line: 1,
    content: "Has two dogs",
  });
  expect(onSaved).toHaveBeenCalled();
});

it("deletes an entry with null content", async () => {
  await run(() => entrySave.run(null));
  expect(mocks.rpc).toHaveBeenCalledWith("aboutMe/edit", {
    documentId: "doc-1",
    revision: 4,
    line: 1,
    content: null,
  });
});

it("changes and clears the saved city as a preference", async () => {
  entry = { kind: "location", text: "Lisbon" };
  await act(async () => root.render(<Screen />));
  await run(() => entrySave.run(null));
  expect(mocks.rpc).toHaveBeenCalledWith("preferences/update", { location: "" });
});

it("reads the list again and reports a conflict from a stale edit", async () => {
  mocks.rpc.mockImplementation(async (method: string) => {
    if (method === "aboutMe/edit") throw Object.assign(new Error("stale"), { code: "CONFLICT" });
    return about;
  });
  await run(() => entrySave.run("Has two dogs"));
  expect(onConflict).toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  expect(mocks.rpc.mock.calls.filter(([method]) => method === "aboutMe/read")).toHaveLength(2);
});
