// Installs a Lares installer on Windows, presses the app's real "Restart to update" and fails unless
// the new app opens. Run by release-lares-windows before it publishes; see the desktop-updates skill.
//
//   node check-windows-update.mjs updates <installed.exe> <update.exe>
//   node check-windows-update.mjs blocked <installed.exe>
//
// `updates`: the update installs, replaces the old app and opens by itself.
// `blocked`: Windows cannot run the update, so Lares stays open and says so.
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [mode, installed, update] = process.argv.slice(2);
if (!["updates", "blocked"].includes(mode) || !installed || (mode === "updates" && !update)) {
  console.error(
    "Usage: check-windows-update.mjs updates <installed> <update> | blocked <installed>",
  );
  process.exit(2);
}
const PORT = 45999;
const ORIGIN = `http://127.0.0.1:${PORT}`;
// Higher than any release, so the app under test always takes it.
const OFFERED = "99.0.0";
const SETUP = `Lares-Setup-${OFFERED}.exe`;
const START_LIMIT_MS = 180_000;
const UPDATE_LIMIT_MS = 180_000;
const STAYS_OPEN_MS = 10_000;

const appDir = path.join(process.env.LOCALAPPDATA, "Programs", "lares");
const exe = path.join(appDir, "Lares.exe");
const oldAppMarker = path.join(appDir, "resources", "old-app.txt");
const payload =
  mode === "updates" ? readFileSync(update) : Buffer.from("Not a program, so Windows refuses it.");

const seen = { pages: 0, pressed: false, result: null, lastBeat: 0, state: null };
const started = Date.now();
const log = (line) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${line}`);

// Stands in for the web app. It reads the same bridge the "Restart to update" button does.
const page = `<!doctype html><meta name="theme-color" content="#171513"><title>Lares</title>
<div id="root" data-app-ready="true"><main>Update check</main></div><script>
const send = (path, body) =>
  fetch(path, { method: "POST", body: JSON.stringify(body ?? null) }).then((r) => r.json());
const update = window.laresDesktop?.update;
if (update) {
  send("/opened").then(() => update.check());
  setInterval(async () => {
    const { press } = await send("/state", await update.state());
    if (press) {
      update.install().then((r) => send("/result", r), (e) => send("/result", { thrown: String(e) }));
    }
  }, 500);
}
</script>`;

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
    if (url === "/feed/latest.yml") {
      const sha512 = createHash("sha512").update(payload).digest("base64");
      return response.end(
        `version: ${OFFERED}\nfiles:\n  - url: ${SETUP}\n    sha512: ${sha512}\n    size: ${payload.length}\npath: ${SETUP}\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`,
      );
    }
    if (url === `/feed/${SETUP}`) return response.end(payload);
    if (url.startsWith("/feed/")) return response.writeHead(404).end();
    if (url.startsWith("/rpc/")) return json({ json: { ok: true, version: "0.0.0" } });
    if (url === "/opened") {
      seen.pages += 1;
      log(`the app opened (${seen.pages})`);
      return json({});
    }
    if (url === "/state") {
      const state = body();
      seen.lastBeat = Date.now();
      const line = `${state.currentVersion} ${state.phase} ${state.message ?? ""}`;
      if (line !== seen.state) log(line);
      seen.state = line;
      const press = state.phase === "ready" && !seen.pressed;
      if (press) {
        seen.pressed = true;
        log("pressing Restart to update");
      }
      return json({ press });
    }
    if (url === "/result") {
      seen.result = body();
      log(`the app answered ${JSON.stringify(seen.result)}`);
      return json({});
    }
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
});

// Never blocks, because the app talks to this process meanwhile.
function powershell(script) {
  return new Promise((resolve) => {
    execFile(
      "powershell",
      ["-NoProfile", "-Command", script],
      { timeout: 60_000 },
      (_error, stdout) => resolve(stdout),
    );
  });
}

/** The installer opens the new app itself, so it does not get this check's address to report to. */
async function reopened() {
  const running = await powershell(
    "Get-CimInstance Win32_Process -Filter \"Name='Lares.exe'\" | % CommandLine",
  );
  return running.includes(" --updated");
}

async function report(problem) {
  console.error(`::error::${problem}`);
  const evidence = path.resolve("update-check");
  mkdirSync(evidence, { recursive: true });
  console.error(
    await powershell(
      "Get-CimInstance Win32_Process | ? { $_.Name -match 'lares|elevate|uninst|Un_|WerFault' } | % { \"$($_.ProcessId) $($_.CommandLine)\" }",
    ),
  );
  await powershell(
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${path.join(evidence, `${mode}.png`)}')`,
  );
  process.exit(1);
}

async function until(done, limit, problem) {
  const end = Date.now() + limit;
  while (!(await done())) {
    if (Date.now() > end) await report(problem);
    await delay(500);
  }
}

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
execFileSync(path.resolve(installed), ["/S"]);
if (!existsSync(exe)) await report("The installer did not install Lares.");
writeFileSync(oldAppMarker, "Gone once the update has replaced this folder.");
writeFileSync(
  path.join(appDir, "resources", "app-update.yml"),
  `provider: generic\nurl: ${ORIGIN}/feed\nupdaterCacheDirName: lares-updater\n`,
);
spawn(exe, [], {
  detached: true,
  stdio: "ignore",
  env: { ...process.env, LARES_WEB_URL: ORIGIN },
}).unref();
await until(() => seen.pressed, START_LIMIT_MS, "Lares never offered Restart to update.");

if (mode === "updates") {
  await until(
    async () => !existsSync(oldAppMarker) && (await reopened()),
    UPDATE_LIMIT_MS,
    "Restart to update closed Lares and the new version did not open.",
  );
  log("the new version opened");
  await delay(STAYS_OPEN_MS);
  if (!(await reopened())) await report("The new version opened and closed again.");
} else {
  await until(
    async () => {
      if (seen.result !== null) return true;
      // Windows says no in a box of its own; close it as a person would.
      await powershell(
        "Start-Sleep 3; Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.SendKeys]::SendWait('{ESC}')",
      );
      return seen.result !== null;
    },
    UPDATE_LIMIT_MS,
    "Lares did not answer the button.",
  );
  if (!seen.result.message) await report("Lares did not say that Windows stopped the update.");
  await delay(STAYS_OPEN_MS);
  if (Date.now() - seen.lastBeat > 5_000 || seen.pages !== 1 || !existsSync(oldAppMarker)) {
    await report("Lares closed although the update could not start.");
  }
}
log("passed");
process.exit(0);
