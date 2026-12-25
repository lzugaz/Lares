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
        spawn("cmd", ["/c", "start", "", url], { stdio: "ignore" });
      },
      mark: async (at, mark) => console.log("MARK", JSON.stringify({ at, mark })),
    })!;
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
        element: row(tree, /textfield.*Search|Search.*textfield/i) ?? row(tree, /"Search"/)!,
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

  it("opens YouTube and clicks the first video", async () => {
    const opened = await timed("open youtube", () =>
      screen.run!(
        scope,
        [
          {
            kind: "url",
            url: "https://www.youtube.com/results?search_query=blender+open+movie",
            browser: "Google Chrome",
          },
        ],
        { report: true },
      ),
    );
    console.log("OPENED", JSON.stringify(opened));
    const app = "front" in opened ? opened.front! : "chrome";
    let seen = await timed("observe youtube", () => screen.observe(scope, app, front));
    console.log(seen.title, seen.tree.length, seen.tree.slice(0, 14_000));
    console.log(`SHOT:youtube:${seen.image?.data}`);
    await sleep(4_000);
    seen = await timed("observe youtube again", () => screen.observe(scope, app, front));
    console.log("LATER", seen.title, seen.tree.length, seen.tree.slice(0, 14_000));
    const video = row(seen.tree, /(minutes|seconds|hour)/i);
    console.log("VIDEO", video);
    const clicked = await timed("click video", () =>
      screen.act(scope, app, [{ kind: "click", element: video! }], front),
    );
    console.log("RESULT youtube", clicked.error, clicked.observation?.title);
    await sleep(4_000);
    const after = await screen.observe(scope, app, front);
    console.log("AFTER", after.title);
    console.log(`SHOT:video:${after.image?.data}`);
    const home = await screen.run!(
      scope,
      [{ kind: "url", url: "https://www.youtube.com/", browser: "Google Chrome" }],
      { report: true },
    );
    const page = await screen.observe(scope, app, front);
    console.log("HOME", JSON.stringify(home), page.title, page.tree.slice(0, 5_000));
    console.log(`SHOT:home:${page.image?.data}`);
  }, 180_000);

  it("opens VS Code and runs commands in its terminal", async () => {
    const opened = await timed("open code", () =>
      screen.run!(scope, [{ kind: "open", app: "Visual Studio Code" }], { report: true }),
    );
    console.log("OPENED", JSON.stringify(opened));
    let seen = await timed("observe code", () =>
      screen.observe(scope, "Visual Studio Code", front),
    );
    console.log(seen.app, seen.title, seen.tree.slice(0, 9_000));
    console.log(`SHOT:code:${seen.image?.data}`);
    const skip = row(seen.tree, /without signing in/i);
    console.log("SKIP", skip);
    if (skip !== undefined) await timed("skip welcome", () => screen.act(scope, "Code", [{ kind: "click", element: skip }], front)).then((r) => console.log("RESULT skip", r.completed, r.error));
    await sleep(2_000);
    let again = await screen.observe(scope, "Code", { ...front, image: false });
    const next = row(again.tree, /button.*(continue|get started|skip|done|close)/i);
    if (next !== undefined) await screen.act(scope, "Code", [{ kind: "click", element: next }], front).then((r) => console.log("RESULT next", r.completed, r.error));
    await sleep(2_000);
    await sleep(5_000);
    await timed("terminal key", () =>
      screen.run!(scope, [{ kind: "key", key: "`", modifiers: ["ctrl"] }], { report: true }),
    ).then((r) => console.log(JSON.stringify(r)));
    await sleep(5_000);
    seen = await screen.observe(scope, "Visual Studio Code", front);
    console.log("TERMINAL", seen.tree.slice(0, 9_000));
    console.log(`SHOT:terminal:${seen.image?.data}`);
    const out = path.join(dir, "made.txt");
    const typed = await timed("type commands", () =>
      screen.act(
        scope,
        "Visual Studio Code",
        [{ kind: "type", text: `echo mercury > "${out}"\necho second >> "${out}"\n` }],
        front,
      ),
    );
    console.log("RESULT code", JSON.stringify({ completed: typed.completed, error: typed.error }));
    await sleep(3_000);
    const after = await screen.observe(scope, "Code", front);
    console.log(`SHOT:ran:${after.image?.data}`);
    const { readFile } = await import("node:fs/promises");
    const made = await readFile(out);
    console.log("MADE", made.toString("latin1"));
    expect(made.length).toBeGreaterThan(0);
  }, 180_000);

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
