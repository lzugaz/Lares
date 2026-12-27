// Installs a Lares installer on Windows, turns "Always on" on and off in the real app and fails
// unless Windows itself shows each change. Run by release-lares-windows.
//
//   node check-windows-always-on.mjs <installer.exe>
//
// A closed lid cannot be tried on a virtual machine; the lid setting is read back instead, with
// LARES_ASSUME_LID standing in for the lid this machine does not have.
import { execFile, execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const installer = process.argv[2];
if (!installer) {
  console.error("Usage: check-windows-always-on.mjs <installer>");
  process.exit(2);
}
const PORT = 45999;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const LIMIT_MS = 180_000;
const appDir = path.join(process.env.LOCALAPPDATA, "Programs", "lares");
const exe = path.join(appDir, "Lares.exe");
const userData = path.join(process.env.APPDATA, "Lares");
const settings = path.join(userData, "always-on.json");
const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RECORDS_KEY = "HKCU\\Software\\Lares\\AlwaysOn\\Lid";
const LID = ["SUB_BUTTONS", "LIDACTION"];
const env = {
  ...process.env,
  LARES_ASSUME_LID: "1",
  LARES_DISABLE_AUTO_UPDATE: "1",
  LARES_DISABLE_BUNDLED_RENDERER: "1",
};

const started = Date.now();
const log = (line) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${line}`);

// Stands in for the web app: reads and presses the same bridge the sidebar switch does.
const page = `<!doctype html><meta name="theme-color" content="#171513"><title>Lares</title>
<div id="root" data-app-ready="true"><main>Always on check</main></div><script>
const send = (path, body) =>
  fetch(path, { method: "POST", body: JSON.stringify(body ?? null) }).then((r) => r.json());
const alwaysOn = window.laresDesktop?.alwaysOn;
let busy = false;
if (alwaysOn) setInterval(async () => {
  const { press } = await send("/state", await alwaysOn.state());
  if (press === null || busy) return;
  busy = true;
  await send("/pressed", await alwaysOn.update(press));
  busy = false;
}, 500);
</script>`;

const seen = { state: undefined, at: 0, press: null, answer: undefined };
const server = http.createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const json = (value) => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(value));
    };
    const body = () => JSON.parse(Buffer.concat(chunks).toString() || "null");
    const url = new URL(request.url, ORIGIN).pathname;
    if (url.startsWith("/rpc/")) return json({ json: { ok: true, version: "0.0.0" } });
    if (url === "/state") {
      seen.state = body();
      seen.at = Date.now();
      const press = seen.press;
      seen.press = null;
      return json({ press });
    }
    if (url === "/pressed") {
      seen.answer = body();
      log(`the switch answered ${JSON.stringify(seen.answer)}`);
      return json({});
    }
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
});

/** Never blocks, because the app talks to this process meanwhile. */
function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 60_000 }, (error, stdout) => resolve(error ? null : stdout));
  });
}
const powershell = (script) => run("powershell", ["-NoProfile", "-Command", script]);

async function lid() {
  const output = await run("powercfg", ["/qh", "SCHEME_CURRENT", ...LID]);
  const [ac, dc] = output
    .match(/0x[0-9a-f]{8}/gi)
    .slice(-2)
    .map(Number);
  return { ac, dc };
}
const runEntry = () => run("reg", ["query", RUN_KEY, "/v", "LaresAlwaysOn"]);
/** Whether `powercfg /requests` lists Lares under SYSTEM. */
async function held() {
  const output = await run("powercfg", ["/requests"]);
  if (output === null) await fail("powercfg /requests needs an administrator.");
  return /SYSTEM:[\s\S]*?Lares: Always on[\s\S]*?AWAYMODE:/.test(output);
}
const processes = async (filter = "") =>
  Number(await powershell(`@(Get-Process Lares -ErrorAction SilentlyContinue ${filter}).Count`));
const windows = () => processes("| Where-Object MainWindowHandle -ne 0");

async function fail(problem) {
  console.error(`::error::${problem}`);
  const evidence = path.resolve("update-check");
  mkdirSync(evidence, { recursive: true });
  console.error(await run("powercfg", ["/requests"]));
  console.error(await runEntry());
  console.error(await run("reg", ["query", RECORDS_KEY]));
  console.error(JSON.stringify(await lid()));
  console.error(existsSync(settings) ? readFileSync(settings, "utf8") : "no settings file");
  console.error(
    await powershell(
      "Get-CimInstance Win32_Process | ? { $_.Name -match 'lares|uninst|Un_' } | % { \"$($_.ProcessId) $($_.CommandLine)\" }",
    ),
  );
  await powershell(
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${path.join(evidence, "always-on.png")}')`,
  );
  process.exit(1);
}
async function until(done, problem, limit = LIMIT_MS) {
  const end = Date.now() + limit;
  while (!(await done())) {
    if (Date.now() > end) await fail(problem);
    await delay(500);
  }
}
async function check(condition, problem) {
  if (!condition) await fail(problem);
  log(`ok: ${problem.replace(/^Expected /, "")}`);
}

/** Opens the app on this check's page, as the person would. */
async function open() {
  seen.state = undefined;
  seen.at = 0;
  spawn(exe, [], {
    detached: true,
    stdio: "ignore",
    env: { ...env, LARES_WEB_URL: ORIGIN },
  }).unref();
  await until(() => seen.state !== undefined, "Lares did not open with an Always on switch.");
}
async function quit() {
  await run("taskkill", ["/F", "/T", "/IM", "Lares.exe"]);
  await until(async () => (await processes()) === 0, "Lares did not end.");
}
/** Presses the switch; the first time on, also answers the box that asks. */
async function press(on) {
  seen.answer = undefined;
  seen.press = on;
  await until(async () => {
    if (seen.answer !== undefined) return true;
    await powershell(
      "Start-Sleep 3; Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.SendKeys]::SendWait('{ENTER}')",
    );
    return seen.answer !== undefined;
  }, "The switch did not answer.");
  await check(seen.answer?.enabled === on, `Expected the switch to say ${on ? "on" : "off"}`);
}
async function expectOn(when) {
  await check(await held(), `Expected powercfg /requests to list Lares ${when}`);
  const entry = await runEntry();
  await check(
    entry?.includes("Lares.exe") && entry.includes("--background"),
    `Expected the sign-in entry ${when}`,
  );
  await check(
    (await lid()).ac === 0,
    `Expected the plugged-in lid action to be Do nothing ${when}`,
  );
  await check((await lid()).dc === 1, `Expected the battery lid action untouched ${when}`);
}
async function expectOff(when) {
  await check(!(await held()), `Expected no power request from Lares ${when}`);
  await check((await runEntry()) === null, `Expected no sign-in entry ${when}`);
  await check((await lid()).ac === 1, `Expected the person's lid action back ${when}`);
  await check((await lid()).dc === 1, `Expected the battery lid action untouched ${when}`);
}

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
for (const which of ["/setacvalueindex", "/setdcvalueindex"])
  execFileSync("powercfg", [which, "SCHEME_CURRENT", ...LID, "1"]);
execFileSync("powercfg", ["/setactive", "SCHEME_CURRENT"]);
execFileSync(path.resolve(installer), ["/S"]);
if (!existsSync(exe)) await fail("The installer did not install Lares.");
mkdirSync(userData, { recursive: true });
rmSync(settings, { force: true });
writeFileSync(
  path.join(userData, "setup.json"),
  JSON.stringify({ mode: "new", serverUrl: ORIGIN }),
);

await open();
await expectOff("before the switch was ever on");
await press(true);
await expectOn("with the switch on and no bot working");
await press(false);
await expectOff("after turning it off");

await press(true);
await quit();
log("Lares was killed with the switch on");
await open();
await check(seen.state?.enabled === true, "Expected the switch still on after a restart");
await expectOn("after a restart");
await press(false);
await expectOff("after turning it off, although Lares had been killed");

await press(true);
await quit();
rmSync(settings);
log("Lares was killed and its settings file lost");
await open();
await until(async () => (await runEntry()) === null, "The lost switch left its sign-in entry.");
await expectOff("after the settings file was lost");

await press(true);
const command = /REG_SZ\s+(.+)/.exec(await runEntry())[1].trim();
await quit();
log(`starting as Windows would at sign-in: ${command}`);
spawn(command, [], { shell: true, detached: true, stdio: "ignore", env }).unref();
await until(held, "Started at sign-in, Lares did not hold off sleep.");
await delay(15_000);
await check((await processes()) > 0, "Expected Lares still running after the sign-in start");
await check((await windows()) === 0, "Expected no window after the sign-in start");
spawn(exe, [], { detached: true, stdio: "ignore", env }).unref();
await until(async () => (await windows()) > 0, "Opening Lares again showed no window.");
log("ok: opening Lares again showed a window");

await quit();
await open();
await powershell("Get-Process Lares | ? MainWindowHandle -ne 0 | % { $_.CloseMainWindow() }");
await until(async () => (await windows()) === 0, "The window did not close.");
await delay(5_000);
await check((await processes()) > 0, "Expected Lares to stay running after its window closed");
await check(await held(), "Expected the power request with the window closed");

await quit();
execFileSync(path.resolve(installer), ["/S", "--updated"]);
await check((await runEntry()) !== null, "Expected the sign-in entry kept by an update");
await check((await lid()).ac === 0, "Expected the lid action kept by an update");
await open();
await check(seen.state?.enabled === true, "Expected the switch still on after an update");
await expectOn("after an update");

// Run from a copy outside the app's folder, as Windows does, or the uninstaller's own "close
// Lares" step stops it. `_?=` makes it wait here instead of handing over and returning at once.
const uninstaller = path.join(process.env.TEMP, "lares-check-uninstall.exe");
copyFileSync(path.join(appDir, "Uninstall Lares.exe"), uninstaller);
execFileSync(uninstaller, ["/S", `_?=${appDir}`]);
await until(async () => (await processes()) === 0, "The uninstaller left Lares running.");
await expectOff("after uninstalling with the switch on");
await check(!existsSync(exe), "Expected Lares uninstalled");
log("passed");
process.exit(0);
