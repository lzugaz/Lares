import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { HostScreen } from "@lares/adapters/host-screen";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createDesktopHostScreen,
  SCREEN_DRIVER_RELEASES,
  screenDriverInstaller,
} from "./host-screen.js";

const scope = { botId: "screen-helper", signal: new AbortController().signal };
const front = { front: true } as const;
const timed = async <T>(name: string, work: () => Promise<T>) => {
  const at = Date.now();
  try {
    const value = await work();
    console.log(`TIME ${name} ${Date.now() - at}ms`);
    return value;
  } catch (error) {
    console.log(`TIME ${name} FAILED ${Date.now() - at}ms ${error}`);
    throw error;
  }
};
const row = (tree: string, wanted: RegExp) => {
  const line = tree.split("\n").find((text) => /\[\d+\]/.test(text) && wanted.test(text));
  return line ? Number(/\[(\d+)\]/.exec(line)![1]) : undefined;
};

let bin = "";
const driver = async (...args: string[]) => {
  const { readdir } = await import("node:fs/promises");
  const { execFile } = await import("node:child_process");
  const exe = (await readdir(bin, { recursive: true })).find((name) => name.endsWith(".exe"))!;
  return new Promise((resolve) => execFile(path.join(bin, exe), args, (_error, out) => resolve(String(out).trim().slice(0, 600))));
};
describe.runIf(process.platform === "win32" && process.env.CI)("Mercury on real apps", () => {
  let dir: string;
  let screen: HostScreen;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lares-mercury-"));
    screen = createDesktopHostScreen({
      platform: "win32",
      driver: screenDriverInstaller({
        dir: path.join(dir, "bin"),
        fetch: (url) => fetch(url),
        release: SCREEN_DRIVER_RELEASES.win32,
      }),
      home: path.join(dir, "home"),
      permissions: {
        isTrustedAccessibilityClient: () => false,
        getMediaAccessStatus: () => "denied",
        requestScreenCapture: async () => [],
      },
      locked: () => false,
      openPage: async (url) => {
        const child = spawn("powershell", ["-NoProfile", "-Command", `Start-Process '${url}'`]);
        child.stderr.on("data", (d) => console.log("NOW open", String(d)));
      },
      mark: async (at, mark) => console.log("MARK", JSON.stringify({ at, mark })),
    })!;
    bin = path.join(dir, "bin");
    console.log(JSON.stringify(await screen.apps!(scope)));
  }, 120_000);

  it("works a page with the real mouse and keyboard", async () => {
    const file = path.join(dir, "page.html");
    await writeFile(
      file,
      `<!doctype html><title>start</title><body style="margin:0;font:20px sans-serif">
      <button style="position:absolute;left:40px;top:40px;width:200px;height:60px" onclick="document.title='clicked '+event.isTrusted">Press me</button>
      <canvas id=c width=300 height=200 style="position:absolute;left:40px;top:140px;background:#9cf"></canvas>
      <input aria-label="Search" style="position:absolute;left:400px;top:40px;width:300px" onkeydown="if(event.key=='Enter')document.title='searched '+this.value">
      <textarea aria-label="Notes" style="position:absolute;left:400px;top:120px;width:300px;height:120px"></textarea>
      <div style="height:4000px"></div>
      <script>c.onclick=e=>document.title='canvas '+e.offsetX+','+e.offsetY;let d;c.onmousedown=e=>d=e.offsetX;c.onmouseup=e=>{if(Math.abs(e.offsetX-d)>20)document.title='dragged '+d+' to '+e.offsetX};c.oncontextmenu=e=>{e.preventDefault();document.title='right'};c.ondblclick=()=>document.title='double';onscroll=()=>document.title='scrolled '+scrollY</script>`,
    );
    spawn(
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      ["--no-first-run", "--no-default-browser-check", `file:///${file.replace(/\\/g, "/")}`],
      { detached: true, stdio: "ignore" },
    );
    await sleep(12_000);
    const seen = await timed("observe with picture", () =>
      screen.observe(scope, "Google Chrome", front),
    );
    console.log(
      seen.app,
      seen.title,
      JSON.stringify({ w: seen.image?.width, h: seen.image?.height }),
      seen.tree,
    );
    console.log(`SHOT:page:${seen.image?.data}`);
    const act = async (name: string, actions: Parameters<HostScreen["act"]>[2]) => {
      const done = await timed(name, () => screen.act(scope, "Google Chrome", actions, front));
      console.log(
        "RESULT",
        name,
        JSON.stringify({
          completed: done.completed,
          error: done.error,
          title: done.observation?.title,
        }),
      );
      return done;
    };
    const now = async () =>
      await screen.observe(scope, "Google Chrome", { ...front, image: false });
    await act("mark", [{ kind: "mark", element: row(seen.tree, /Press me/)!, label: "Here" }]);
    await act("click element", [{ kind: "click", element: row(seen.tree, /Press me/)! }]);
    let tree = (await now()).tree;
    await act("type into element", [
      { kind: "type", element: row(tree, /Notes/)!, text: "one\ntwo" },
    ]);
    tree = (await now()).tree;
    console.log(tree);
    await act("search and return", [
      {
        kind: "click",
        element: row(tree, /textfield "Search"/)!,
      },
      { kind: "type", text: "lares cats" },
      { kind: "key", key: "return" },
    ]);
    const picture = await screen.observe(scope, "chrome", front);
    // The page starts below the browser's own bars; the canvas is light blue.
    const top = picture.image!.height * 0.35;
    await act("click point", [{ kind: "click", x: 150, y: top }]);
    await act("right click point", [{ kind: "click", x: 150, y: top, button: "right" }]);
    await act("double click point", [{ kind: "click", x: 150, y: top, double: true }]);
    await act("drag", [{ kind: "drag", x: 100, y: top, toX: 200, toY: top }]);
    await act("scroll", [{ kind: "scroll", direction: "down", amount: 5 }]);
  }, 180_000);

  const direct = async (said: string) => {
    const { matchScreenRequest } = await import("../../../../../packages/core/src/computers/screen-request.js");
    const { canDoDirectly, doDirectly } = await import("../../../../../packages/adapters/src/screen-helper/screen-helper-direct.js");
    const { hostScreenFailure, HostScreenError } = await import("../../../../../packages/adapters/src/computers/screens/host-screen.js");
    const from = Date.now();
    const parts = matchScreenRequest(said, "win32");
    console.log("SAID", said, JSON.stringify(parts));
    const computer = async (request: any): Promise<any> => {
      const at = Date.now();
      let answer: any;
      try {
        if (request.method === "screenRun") answer = await screen.run!(scope, request.steps, { report: request.report });
        else if (request.method === "screenApps") answer = await screen.apps!(scope);
        else if (request.method === "screenObserve") answer = await screen.observe(scope, request.app, { image: request.image, front: true });
        else answer = await screen.act(scope, request.app, request.actions, { front: true });
      } catch (error) {
        if (!(error instanceof HostScreenError)) throw error;
        answer = hostScreenFailure(error);
      }
      const { observation, tree, ...rest } = answer;
      console.log(`TIME  ${request.method} ${Date.now() - at}ms ${JSON.stringify(request.actions ?? request.steps ?? "")} -> ${JSON.stringify(rest).slice(0, 200)} ${(tree ?? observation?.tree)?.length ?? ""}`);
      last = tree ?? observation?.tree ?? last;
      return answer;
    };
    if (!parts || !(await canDoDirectly(parts, computer))) throw new Error("not direct");
    const result = await doDirectly(parts, {
      computer,
      confirm: async (steps) => console.log("CONFIRM", JSON.stringify(steps)),
      emit: (event) => console.log("STEP", Date.now() - from, JSON.stringify(event)),
      signal: scope.signal,
      asks: false,
      platform: "win32",
    });
    console.log(`RESULT direct ${Date.now() - from}ms ${JSON.stringify(result)}`);
    return result;
  };
  let last = "";
  const shot = async (name: string, app: string) => {
    const seen = await screen.observe(scope, app, front);
    console.log("NOW", name, seen.title, JSON.stringify((await screen.apps!(scope)).windows));
    console.log(`SHOT:${name}:${seen.image?.data}`);
    return seen;
  };

  it("does requests in a browser without a model", async () => {
    const played = await direct("open youtube and search for blender open movie and click on the first video");
    if (!played.finished) console.log(last.slice(0, 12_000));
    await shot("video", "chrome");
    const typed = await direct("search wikipedia for alan turing and click on Contents");
    if (!typed.finished) console.log(last.slice(0, 6_000));
    await shot("wiki", "chrome");
    expect(played.finished).toBe(true);
  }, 120_000);

  it("opens VS Code and runs commands in its terminal", async () => {
    const { mkdir, readdir } = await import("node:fs/promises");
    const user = path.join(process.env.APPDATA!, "Code", "User");
    await mkdir(user, { recursive: true });
    await writeFile(path.join(user, "settings.json"), JSON.stringify({ "workbench.startupEditor": "none", "workbench.welcomePage.experimentalOnboarding": false, "workbench.welcomePage.walkthroughs.openOnInstall": false, "chat.disableAIFeatures": true, "security.workspace.trust.enabled": false, "terminal.integrated.cwd": dir }));
    const result = await direct("open up vs code and run mkdir mercury and mkdir second");
    await sleep(4_000);
    if (!result.finished) console.log("TREE", last.slice(0, 12_000));
    await shot("code", "Code").catch((error) => console.log("NOW code", String(error)));
    const made = (await readdir(dir)).filter((name) => /mercury|second/.test(name));
    console.log("MADE", made.join(" "));
    expect(made).toHaveLength(2);
  }, 120_000);

  it("clicks through a window kept on top only while told to", async () => {
    const main = path.join(dir, "box.cjs");
    await writeFile(
      main,
      `const { app, BrowserWindow } = require("electron");
       app.whenReady().then(() => {
         const make = (x, title) => { const w = new BrowserWindow({ x, y: 60, width: 440, height: 260, frame: false, title }); w.loadURL("data:text/html,<title>" + title + "</title><body style='background:%23fc9' onclick=\\"document.title='" + title + " hit'\\">" + title); w.on("page-title-updated", (_e, t) => console.log("TITLE " + t)); w.webContents.on("input-event", (_e, input) => input.type === "mouseDown" && console.log("DOWN " + title)); return w; };
         const under = make(60, "under"); let hits = 0;
         const box = make(60, "box");
         box.setAlwaysOnTop(true, "screen-saver");
         setInterval(() => require("fs").existsSync(require("path").join(__dirname, "through")) && box.setIgnoreMouseEvents(true), 100);
         setTimeout(() => console.log("READY"), 1500);
       });`,
    );
    const { createRequire } = await import("node:module");
    const electron = createRequire(import.meta.url)("electron") as unknown as string;
    const child = spawn(electron, [main, "--no-sandbox"], { stdio: ["pipe", "pipe", "pipe"] });
    child.stdout.on("data", (data) => console.log("BOX", String(data).trim()));
    child.stderr.on("data", (data) => console.log("BOXERR", String(data).trim()));
    await sleep(6_000);
    const run = (...args: string[]) =>
      new Promise<void>((resolve) => {
        const click = spawn(process.env.DRIVER_EXE ?? "", args);
        click.stdout.on("data", (data) => console.log("CLICK", String(data).trim().slice(0, 300)));
        click.on("close", () => resolve());
        click.on("error", (error) => {
          console.log(String(error));
          resolve();
        });
      });
    const { readdir } = await import("node:fs/promises");
    const files = (await readdir(path.join(dir, "bin"), { recursive: true })).filter((name) =>
      name.endsWith(".exe"),
    );
    process.env.DRIVER_EXE = path.join(dir, "bin", files[0]!);
    console.log("solid");
    await run("--headed", "mouse-click", "--xy=200,200");
    await sleep(700);
    await writeFile(path.join(dir, "through"), "1");
    await sleep(500);
    console.log("through");
    await run("--headed", "mouse-click", "--xy=200,200");
    await sleep(1_000);
    child.kill();
  }, 60_000);
});
