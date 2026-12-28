import type { ScreenHelperStep } from "@lares/contracts";
import { matchScreenRequest } from "@lares/core";
import { describe, expect, it } from "vitest";
import type { HostScreenRunResult } from "../computers/screens/host-screen.js";
import { canDoDirectly, doDirectly } from "./screen-helper-direct.js";

const YOUTUBE = `- window "cats - YouTube - Google Chrome" (focused)
  - [3] button "Close"
  - [61] group "Chrome Legacy Window"
    - [62] document "cats - YouTube" = "https://www.youtube.com/results?search_query=cats" (readonly)
      - [68] link "YouTube Home" = "https://www.youtube.com/" (readonly)
      - [70] link "How to buy a cat · Sponsored 2 minutes" = "https://www.googleadservices.com/x" (readonly)
      - [102] link "All about cats" = "https://www.youtube.com/watch?v=aaa&list=PL1" (readonly)
      - [112] link "Delete my cat 7 minutes, 45 seconds" = "https://www.youtube.com/watch?v=bbb" (readonly)
      - [113] link "Delete my cat 7 minutes, 45 seconds" = "https://www.youtube.com/watch?v=bbb" (readonly)
      - [125] link "Two cats 4 minutes" = "https://www.youtube.com/watch?v=ccc" (offscreen, readonly)
      - [130] button "Close"
      - [131] button "Send feedback"
  - [140] button "New Tab"`;
const CODE = `- window "Visual Studio Code"
  - [6] document "Visual Studio Code" = "vscode-file://x" (readonly)
    - [67] textfield "notes.md" = "hello"`;

function work(trees: string[], options: { front?: string; run?: HostScreenRunResult } = {}) {
  const requests: Record<string, unknown>[] = [];
  const asked: ScreenHelperStep[][] = [];
  return {
    requests,
    asked,
    computer: async (request: Record<string, unknown>) => {
      requests.push(request);
      if (request.method === "screenApps") return { installed: [], windows: [{ app: "chrome" }] };
      if (request.method === "screenRun")
        return options.run ?? { completed: 1, front: options.front ?? "chrome" };
      if (request.method === "screenAct") return { completed: 1 };
      return { app: "chrome", tree: trees.length > 1 ? trees.shift() : trees[0] };
    },
    confirm: async (steps: ScreenHelperStep[]) => void asked.push(steps),
    emit: () => undefined,
    signal: new AbortController().signal,
    asks: false,
    platform: "win32",
  } as never as Parameters<typeof doDirectly>[1] & {
    requests: typeof requests;
    asked: typeof asked;
  };
}
const parts = (text: string) => matchScreenRequest(text, "win32")!;
const acted = (requests: Record<string, unknown>[]) =>
  requests.filter((request) => request.method === "screenAct").map((request) => request.actions);

describe("requests done without a model", () => {
  it("waits for the page, then clicks the first video that is no ad and no playlist", async () => {
    const on = work(["- window (focused)", YOUTUBE]);
    const result = await doDirectly(parts("open up youtube and click on the first video"), on);
    expect(result).toEqual({ finished: true });
    expect(acted(on.requests)).toEqual([[{ kind: "click", element: 112 }]]);
    expect(on.asked).toEqual([]);

    const second = work([YOUTUBE]);
    await doDirectly(parts("play the second video"), second);
    expect(acted(second.requests)).toEqual([[{ kind: "click", element: 125 }]]);
  });

  it("clicks what was named, in the page before the browser, and asks where it sends", async () => {
    const close = work([YOUTUBE]);
    await doDirectly(parts("click close"), close);
    expect(acted(close.requests)).toEqual([[{ kind: "click", element: 130 }]]);

    const send = work([YOUTUBE]);
    await doDirectly(parts("click the send feedback button"), send);
    expect(send.asked).toHaveLength(1);
  });

  it("leaves what is not plainly there to the model, with what was already done", async () => {
    const on = work([YOUTUBE]);
    expect(await doDirectly(parts("click cats"), on)).toEqual({
      finished: false,
      did: [],
      front: "chrome",
    });
    expect(acted(on.requests)).toEqual([]);
  });

  it("types approved commands into the editor's terminal, never into the file", async () => {
    const said = parts("open vs code and run git status and npm test");
    const terminal = `${CODE}\n    - [90] textfield "Terminal 1, pwsh" (focused)`;
    const on = work([CODE, CODE, terminal], { front: "Code" });
    expect(await canDoDirectly(said, on.computer)).toBe(true);
    // Commands run out of sight, so the box says they were sent.
    expect(await doDirectly(said, on)).toEqual({ finished: true, unchecked: true });
    expect(on.asked).toHaveLength(1);
    expect(on.asked[0]!.at(-1)).toMatchObject({ kind: "type", detail: "git status\nnpm test\n" });
    expect(acted(on.requests).at(-1)).toEqual([
      { kind: "type", text: "git status\nnpm test\n", element: 90 },
    ]);
    // In a browser there is no telling where the commands would go.
    expect(await canDoDirectly(parts("run npm test"), on.computer)).toBe(false);
  });
});
