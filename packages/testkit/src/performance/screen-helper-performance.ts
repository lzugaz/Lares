/**
 * Where the time goes in "do this on my computer", stage by stage.
 *
 * Real: the helper, its gate, the agent runtime with its HTTP streaming, the step runner and the
 * Windows driver adapter. Simulated: the model server's speed (it reads and writes at a set rate,
 * and like a local server keeps the last prompt so an unchanged beginning is not read again), the
 * link to the computer, how long each driver command and each call into Windows takes, and the
 * apps themselves.
 *
 *   pnpm perf:screen-helper [--json]
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import {
  InMemoryRealtimeFanout,
  PiAgentRuntime,
  prepareScreenHelper,
  runScreenHelper,
} from "@lares/adapters";
import { createAgentDesktopHostScreen } from "@lares/adapters/agent-desktop-host-screen";
import type { HostScreenFront } from "@lares/adapters/host-screen-steps";
import { hostScreenSteps } from "@lares/adapters/host-screen-steps";

interface ModelSpeed {
  /** Before any reading: network, queueing, sampling the first token. */
  startMs: number;
  readTokensPerSecond: number;
  writeTokensPerSecond: number;
}

const SPEEDS: Record<string, ModelSpeed> = {
  "local model": { startMs: 60, readTokensPerSecond: 900, writeTokensPerSecond: 45 },
  "hosted model": { startMs: 450, readTokensPerSecond: 20_000, writeTokensPerSecond: 110 },
};
const LINK_MS = 4;
const COMMAND_START_MS = 25;
/** Listing, raising and typing are calls into Windows from inside the app. */
const NATIVE_MS = 2;
const COMMAND_WORK_MS: Record<string, number> = {
  "list-windows": 12,
  snapshot: 90,
  find: 40,
  screenshot: 120,
  "focus-window": 20,
};
/** How long an app takes to redraw after a click, and to show a window after it is started. */
const REDRAW_MS = 60;
const WINDOW_OPENS_MS = 350;
const PAGE_LOADS_MS = 700;
const CHARS_PER_TOKEN = 4;

type Call = { name: string; arguments: Record<string, unknown> };
interface Scenario {
  name: string;
  asked: string;
  calls: Call[];
  reply?: string;
}

const click = (element: number) => ({ kind: "click", element });
const SCENARIOS: Scenario[] = [
  { name: "plain command", asked: "open notepad and type hello", calls: [] },
  {
    name: "one call, several steps",
    asked: "start a shopping note with milk, bread and eggs",
    calls: [
      {
        name: "do_steps",
        arguments: {
          steps: [
            { kind: "open", app: "Notepad" },
            { kind: "key", key: "n", modifiers: ["ctrl"] },
            {
              kind: "type",
              text: "Shopping list: two pints of milk, a loaf of bread, twelve eggs",
            },
          ],
          last: true,
        },
      },
    ],
  },
  {
    name: "page, then a click",
    asked: "open youtube and find me something funny",
    calls: [{ name: "act", arguments: { actions: [click(12)], last: true } }],
  },
  {
    name: "three steps, then an answer",
    asked: "find out which display scale this computer is set to",
    calls: [
      { name: "do_steps", arguments: { steps: [{ kind: "open", app: "Settings" }] } },
      { name: "act", arguments: { actions: [{ kind: "scroll", direction: "down" }] } },
      { name: "act", arguments: { actions: [{ kind: "key", key: "down" }] } },
      { name: "look", arguments: { query: "scale" } },
    ],
    reply: "The display scale is set to 150 percent.",
  },
];

type Mark = { at: number; what: string; ms?: number };

/** A Windows PC with a few apps, driven through the driver's own command line shape. */
function computer(marks: (what: string, ms?: number) => void) {
  let windows = [{ id: "w-explorer", app_name: "explorer.exe", title: "Documents", pid: 10 }];
  let version = 0;
  let redrawn = 0;
  // A click or a key changes a row or two of a window; scrolling brings in different ones.
  let page = 0;
  let touched = 0;
  const open = (app: string, title: string, after: number) =>
    void sleep(after).then(() => {
      const id = `w-${app}`;
      const others = windows.filter((window) => window.id !== id);
      windows = [{ id, app_name: `${app}.exe`, title, pid: 20 + windows.length }, ...others];
    });
  const tree = () => ({
    role: "window",
    name: windows[0]!.title,
    children: Array.from({ length: 110 }, (_, index) => ({
      role: index % 3 ? "listitem" : "button",
      ref_id: `@s${version}:e${index + 1}`,
      name: `Row ${page * 100 + index + 1} of ${windows[0]!.title}${index === 7 && touched ? `, chosen ${Date.now() >= redrawn ? touched : touched - 1}` : ""}`,
      states: ["enabled"],
    })),
  });
  const run = async (args: readonly string[]) => {
    const command = args.find((arg) => !arg.startsWith("--")) ?? "";
    const ms = COMMAND_START_MS + (COMMAND_WORK_MS[command] ?? 30);
    await sleep(ms);
    marks(`driver ${command}`, ms);
    const ok = (data: unknown) => ({ ok: true, data }) as never;
    if (command === "list-windows")
      return ok(
        windows.map((window) => ({
          ...window,
          accessible: true,
          visible: true,
          minimized: false,
          bounds: { x: 0, y: 0, width: 1600, height: 900 },
        })),
      );
    if (command === "snapshot") version += 1;
    if (command === "snapshot")
      return ok({ snapshot_id: `s${version}`, window: windows[0], tree: tree(), complete: true });
    if (command === "find")
      return ok({
        snapshot_id: `s${version}`,
        matches: [{ role: "edit", ref_id: `@s${version}:e1`, name: "Scale 150%" }],
        match: { role: "scrollarea", ref_id: `@s${version}:e1` },
      });
    if (command !== "focus-window") {
      if (command === "scroll" || command === "mouse-wheel") page += 1;
      else touched += 1;
      redrawn = Date.now() + REDRAW_MS;
    }
    return ok({});
  };
  const driver = createAgentDesktopHostScreen({ run, selfPid: 1 });
  const installed = Array.from({ length: 90 }, (_, index) => ({
    name: `Installed App ${index}`,
    launch: `app-${index}`,
    programs: [`app-${index}`],
  }));
  for (const name of ["Notepad", "Settings"])
    installed.unshift({ name, launch: name, programs: [name.toLowerCase()] });
  const native = async (what: string) => {
    await sleep(NATIVE_MS);
    marks(`native ${what}`, NATIVE_MS);
  };
  const front: HostScreenFront = {
    verifies: true,
    async windows() {
      await native("list-windows");
      return windows.map(({ id, app_name, title }) => {
        const app = app_name.replace(/\.exe$/, "");
        return { id, app, title, programs: [app] };
      });
    },
    async focus(window) {
      await native("focus-window");
      windows = windows.toSorted((a, b) => Number(b.id === window.id) - Number(a.id === window.id));
    },
    async perform(_window, step) {
      await native(step.kind === "key" ? "press" : step.kind);
      if (step.kind === "scroll") page += 1;
      else touched += 1;
      redrawn = Date.now() + REDRAW_MS;
    },
  };
  const steps = hostScreenSteps({
    front,
    apps: {
      list: async () => installed as never,
      start: async (launch: unknown) =>
        open(String(launch).toLowerCase(), String(launch), WINDOW_OPENS_MS),
    } as never,
    openPage: async (url) => {
      open("chrome", `${new URL(url).hostname}/`, 150);
      open("chrome", "YouTube - Google Chrome", PAGE_LOADS_MS);
    },
  });
  async function* request(_user: string, asked: Record<string, unknown>, signal: AbortSignal) {
    const scope = { botId: "helper", signal };
    const from = performance.now();
    await sleep(LINK_MS);
    const app = String(asked.app ?? "");
    const named = asked.front ? await steps.programOf(app, signal) : app;
    const method = String(asked.method);
    if (method === "screenApps") yield await steps.apps(scope);
    if (method === "screenRun") yield await steps.run(scope, asked.steps as never, asked);
    if (method === "screenObserve") yield await driver.observe(scope, named, asked);
    if (method === "screenAct") yield await driver.act(scope, named, asked.actions as never, asked);
    marks(method, performance.now() - from);
  }
  return {
    connected: async () => ({ deviceId: "pc", platform: "win32" }),
    request,
  };
}

/** A chat completions server that takes as long as a model of this speed would. */
async function modelServer(speed: ModelSpeed) {
  let scenario: Scenario | undefined;
  let marks: (what: string, ms?: number) => void = () => undefined;
  let kept = "";
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      messages: { role: string }[];
      tools?: unknown[];
    };
    const [system, ...rest] = body.messages;
    // Chat templates write the instructions, then the tools, then the conversation.
    const prompt = JSON.stringify(system) + JSON.stringify(body.tools ?? []) + JSON.stringify(rest);
    let same = 0;
    while (same < prompt.length && prompt[same] === kept[same]) same += 1;
    kept = prompt;
    const read = Math.round((prompt.length - same) / CHARS_PER_TOKEN);
    const from = performance.now();
    await sleep(speed.startMs + (read / speed.readTokensPerSecond) * 1_000);
    const judging = !body.tools?.length;
    marks(
      `${judging ? "judge" : "model"} reads ${read} of ${Math.round(prompt.length / CHARS_PER_TOKEN)} tokens`,
      performance.now() - from,
    );
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (delta: unknown, finish: string | null = null) =>
      response.write(
        `data: ${JSON.stringify({
          id: "c",
          object: "chat.completion.chunk",
          created: 0,
          model: "fixture",
          choices: [{ index: 0, delta, finish_reason: finish }],
        })}\n\n`,
      );
    const answered = body.messages.filter((message) => message.role === "tool").length;
    const call = judging ? undefined : scenario?.calls[answered];
    const text = judging ? '{"decision":"pass"}' : (scenario?.reply ?? "Done.");
    const written = call ? JSON.stringify(call.arguments) : text;
    const writing = performance.now();
    if (call)
      send({
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: `call-${answered}`,
            type: "function",
            function: { name: call.name, arguments: "" },
          },
        ],
      });
    for (let at = 0; at < written.length; at += CHARS_PER_TOKEN) {
      // Like a real server, it stops once nobody listens.
      if (response.destroyed) return;
      const due = writing + ((at / CHARS_PER_TOKEN + 1) / speed.writeTokensPerSecond) * 1_000;
      await sleep(Math.max(0, due - performance.now()));
      const part = written.slice(at, at + CHARS_PER_TOKEN);
      send(
        call ? { tool_calls: [{ index: 0, function: { arguments: part } }] } : { content: part },
      );
    }
    send({}, call ? "tool_calls" : "stop");
    marks(`${judging ? "judge" : "model"} writes`, performance.now() - writing);
    response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    serve(next: Scenario, mark: typeof marks) {
      scenario = next;
      marks = mark;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function measure(
  scenario: Scenario,
  server: Awaited<ReturnType<typeof modelServer>>,
  runtime: PiAgentRuntime,
  local: boolean,
) {
  let from = 0;
  const timeline: Mark[] = [];
  const mark = (what: string, ms?: number) =>
    void timeline.push({
      at: Math.round(performance.now() - from),
      what,
      ...(ms === undefined ? {} : { ms: Math.round(ms) }),
    });
  server.serve(scenario, () => undefined);
  const prisma = {
    spaceSettingOverride: { findUnique: async () => null },
    userActionApprovalRule: { findMany: async () => [] },
    // Usage is recorded in a database, which is not part of this measurement.
    $transaction: async () => undefined,
  };
  const devices = computer(mark);
  const deps = {
    prisma: prisma as never,
    devices: devices as never,
    runtime,
    realtime: new InMemoryRealtimeFanout(),
    resolveModel: async () =>
      ({
        provider: "openai-compatible",
        id: "fixture",
        apiKey: "fixture",
        baseUrl: server.baseUrl,
        allowPrivateEndpoint: true,
        acceptsImages: false,
        maxTokens: 2_048,
        contextWindow: 65_536,
      }) as never,
  };
  const scope = { userId: randomUUID(), spaceId: randomUUID() };
  // Opening the box, and Live between requests, has a model on this computer ready. A hosted one
  // is not asked, though here both answer from the same private address.
  if (local) await prepareScreenHelper(deps, scope, { deviceId: "pc" });
  timeline.length = 0;
  from = performance.now();
  server.serve(scenario, mark);
  for await (const event of runScreenHelper(deps, scope, {
    text: scenario.asked,
    deviceId: "pc",
  } as never)) {
    if (event.type === "step") mark(`step shown: ${event.step.kind}`);
    if (event.type === "text") mark("first words");
    if (event.type === "failed" || event.type === "ask")
      throw new Error(`${scenario.name}: ${JSON.stringify(event)}`);
    if (event.type === "done") mark("done");
  }
  return timeline;
}

/** The first command that changes something the person can see. */
const VISIBLE = /^(?:driver|native) (?:press|click|type|focus-window|mouse-|scroll)|^window opens/;
const LOOKS = /^driver (?:list-windows|snapshot|find|screenshot)$/;

function summary(timeline: Mark[]) {
  const total = (pattern: RegExp) =>
    timeline.reduce((sum, mark) => sum + (pattern.test(mark.what) ? (mark.ms ?? 0) : 0), 0);
  const firstStep = timeline.find((mark) => mark.what.startsWith("step shown"))?.at;
  return {
    firstStepShown: firstStep ?? 0,
    firstWords: timeline.find((mark) => mark.what === "first words")?.at ?? 0,
    firstEffect: timeline.find((mark) => VISIBLE.test(mark.what))?.at ?? 0,
    done: timeline.at(-1)!.at,
    modelReads: total(/^model reads/),
    modelWrites: total(/^model writes/),
    judge: total(/^judge/),
    computer: total(/^screen/),
    driverCommands: timeline.filter((mark) => mark.what.startsWith("driver")).length,
    driverLooks: timeline.filter((mark) => LOOKS.test(mark.what)).length,
  };
}

const verbose = process.argv.includes("--timeline");
const rows: Record<string, unknown>[] = [];
for (const [model, speed] of Object.entries(SPEEDS)) {
  const server = await modelServer(speed);
  const runtime = new PiAgentRuntime();
  // The first request of all reads the whole prompt; what follows is what a person waits for.
  await measure(SCENARIOS[1]!, server, runtime, false);
  for (const scenario of SCENARIOS) {
    const timeline = await measure(scenario, server, runtime, model.startsWith("local"));
    if (verbose) console.log(`\n${model}: ${scenario.name}\n`, timeline);
    rows.push({ model, scenario: scenario.name, ...summary(timeline) });
  }
  await server.close();
}
if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
else console.table(rows);
