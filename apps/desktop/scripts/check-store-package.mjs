// Installs the Microsoft Store package on a throwaway Windows runner and fails unless it behaves.
// Run by store-lares-windows. It installs a test certificate and deletes Lares's data, so it
// refuses to run anywhere but CI.
//
//   node check-store-package.mjs <out/store> <Setup.exe of the last release> <Setup.exe of this code>
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { SCREEN_DRIVER_RELEASES } from "../src/main/this-computer/screen-driver-releases.ts";

const [outFolder, installer, newInstaller] = process.argv.slice(2);
if (!outFolder || !installer || !newInstaller || process.env.CI !== "true") {
  console.error("Usage (CI only): check-store-package.mjs <out/store> <old> <new>");
  process.exit(2);
}
const built = JSON.parse(readFileSync(path.join(outFolder, "store-package.json"), "utf8"));
const PORT = 45999;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const home = os.homedir();
const normalData = path.join(process.env.APPDATA, "Lares");
const storeData = path.join(home, ".lares-desktop");
const normalApp = path.join(process.env.LOCALAPPDATA, "Programs", "lares");
const evidence = path.resolve("store-check");
mkdirSync(evidence, { recursive: true });

const started = Date.now();
const log = (line) => console.log(`${((Date.now() - started) / 1000).toFixed(1)}s ${line}`);
const pass = (line) => log(`PASS: ${line}`);

// Stands in for the server's web app, and remembers what each request carried.
const requests = [];
const page = `<!doctype html><meta name="theme-color" content="#171513"><title>Lares</title>
<div id="root" data-app-ready="true"><main>Store check</main></div><script>
if (!document.cookie.includes("lares-normal")) document.cookie = "lares-normal=1; max-age=86400";
const beat = async () => fetch("/beat", { method: "POST", body: JSON.stringify({
  update: await window.laresDesktop?.update?.state(), pageApps: Boolean(window.laresDesktop?.pageApps) }) });
beat(); setInterval(beat, 1000);
</script>`;
let beat;
const server = http.createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const url = new URL(request.url, ORIGIN).pathname;
    if (url === "/beat") beat = { ...JSON.parse(Buffer.concat(chunks).toString()), at: Date.now() };
    else {
      const document = request.headers["sec-fetch-dest"] === "document";
      requests.push({ url, document, cookie: request.headers.cookie ?? "", at: Date.now() });
    }
    if (url.startsWith("/rpc/") || url === "/beat") {
      response.setHeader("content-type", "application/json");
      return response.end(JSON.stringify({ json: { ok: true, version: "0.0.0" } }));
    }
    response.setHeader("content-type", "text/html");
    response.end(page);
  });
});

function powershell(script, options = {}) {
  return execFileSync(
    "powershell",
    ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop'; ${script}`],
    { encoding: "utf8", timeout: 180_000, ...options },
  ).trim();
}
const quote = (text) => `'${text.replaceAll("'", "''")}'`;

/** Every Lares process, with the window title Windows shows for it. */
function processes() {
  const out = powershell(
    "@(Get-CimInstance Win32_Process -Filter \"Name='Lares.exe'\" | % { [pscustomobject]@{ id = $_.ProcessId; path = $_.ExecutablePath; command = $_.CommandLine; title = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowTitle } }) | ConvertTo-Json -Compress",
  );
  return out ? [JSON.parse(out)].flat() : [];
}
const fromStore = () => processes().filter((each) => each.path?.includes("\\WindowsApps\\"));
const fromInstaller = () => processes().filter((each) => each.path?.startsWith(normalApp));

async function stop(list) {
  for (const { id } of list()) {
    try {
      process.kill(id);
    } catch {
      // A child that ended with its parent.
    }
  }
  await until(() => list().length === 0, 30_000, "Lares did not stop.");
  await delay(2000);
}

/** The words in a process's window, read as a screen reader would. */
function windowText(id) {
  return powershell(
    `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; $w = [System.Windows.Automation.AutomationElement]::FromHandle((Get-Process -Id ${id}).MainWindowHandle); ($w.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) | % { $_.Current.Name } | ? { $_ }) -join ' | '`,
  );
}

function screenshot(name) {
  try {
    powershell(
      `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save(${quote(path.join(evidence, `${name}.png`))})`,
    );
  } catch (error) {
    log(`no screenshot: ${error.message}`);
  }
}

function fail(problem) {
  console.error(`::error::${problem}`);
  console.error(JSON.stringify(processes(), null, 2));
  console.error(JSON.stringify(requests.slice(-10), null, 2));
  console.error(JSON.stringify(beat));
  screenshot("failure");
  process.exit(1);
}
const check = (ok, what) => (ok ? pass(what) : fail(`Failed: ${what}`));

async function until(done, limit, problem) {
  const end = Date.now() + limit;
  while (!(await done())) {
    if (Date.now() > end) fail(problem);
    await delay(1000);
  }
}

/** Path, size and hash of every file under a folder. */
function snapshot(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
      return `${path.relative(folder, file)} ${statSync(file).size} ${hash}`;
    })
    .sort();
}

function write(root, file, contents) {
  const full = path.join(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, contents);
}

// A copy of the package, signed with a certificate only this runner trusts. The Store signs the
// real one.
const signed = path.join(evidence, "Lares-Store-test-signed.appx");
copyFileSync(built.file, signed);
const thumbprint = powershell(
  `$c = New-SelfSignedCertificate -Type Custom -Subject ${quote(built.publisher)} -KeyUsage DigitalSignature -CertStoreLocation Cert:\\CurrentUser\\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}'); Export-Certificate -Cert $c -FilePath ${quote(path.join(evidence, "test.cer"))} | Out-Null; Import-Certificate -FilePath ${quote(path.join(evidence, "test.cer"))} -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null; $c.Thumbprint`,
);
const signtool = powershell(
  "(Get-ChildItem 'C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.*\\x64\\signtool.exe' | Sort-Object FullName | Select-Object -Last 1).FullName",
);
execFileSync(signtool, ["sign", "/fd", "SHA256", "/sha1", thumbprint, signed], {
  stdio: "inherit",
});

const install = () => powershell(`Add-AppxPackage -Path ${quote(signed)}`);
const installed = () =>
  JSON.parse(
    powershell(
      `$p = Get-AppxPackage -Name ${quote(built.identity)}; if ($p) { $m = Get-AppxPackageManifest $p; [pscustomobject]@{ full = $p.PackageFullName; family = $p.PackageFamilyName; location = $p.InstallLocation; version = "$($p.Version)"; protocols = @($m.Package.Applications.Application.Extensions.Extension.Protocol.Name); capabilities = @($m.Package.Capabilities.ChildNodes.Name) } | ConvertTo-Json -Compress } else { 'null' }`,
    ),
  );
const uninstall = () => powershell(`Remove-AppxPackage -Package ${quote(installed().full)}`);
const startStoreApp = () =>
  spawn("explorer.exe", [`shell:AppsFolder\\${installed().family}!Lares`], {
    detached: true,
    stdio: "ignore",
  }).unref();
/** Where Windows would hide what the package writes under AppData. */
const privateRoaming = () =>
  path.join(process.env.LOCALAPPDATA, "Packages", installed().family, "LocalCache", "Roaming");
const hidden = () => (existsSync(privateRoaming()) ? snapshot(privateRoaming()) : []);

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
rmSync(storeData, { recursive: true, force: true });
rmSync(normalData, { recursive: true, force: true });

// 1. Someone with the normal app, set up and used.
execFileSync(path.resolve(installer), ["/S"]);
write(normalData, "setup.json", `${JSON.stringify({ mode: "existing", serverUrl: ORIGIN })}\n`);
write(normalData, "stack/.env", "ENCRYPTION_KEY=not-a-real-key\n");
write(normalData, "computers/bot/notes.txt", "a bot's file\n");
write(normalData, "computers/bot/Cache/kept.txt", "a bot's folder called Cache\n");
spawn(path.join(normalApp, "Lares.exe"), [], { detached: true, stdio: "ignore" }).unref();
await until(() => beat, 180_000, "The normal app never loaded the test page.");
// Chromium writes cookies to disk every half minute.
await delay(40_000);
check(existsSync(path.join(normalData, "Local State")), "the normal app made real data in AppData");

install();
const info = installed();
log(`installed ${JSON.stringify(info)}`);
check(info.version === built.version, `the package version is ${built.version}`);
check(info.protocols.includes("lares"), "the manifest declares the lares:// link");
check(info.capabilities.includes("microphone"), "the manifest asks for the microphone");

// 2. Both at once: the Store app says so and makes no data folder.
startStoreApp();
await until(
  () => fromStore().some((each) => each.title === "Lares can't start yet"),
  90_000,
  "The Store app did not say the other copy is open.",
);
screenshot("other-copy-open");
const said = windowText(fromStore().find((each) => each.title === "Lares can't start yet").id);
check(said.includes("Another copy of Lares is open"), `it says why: ${said}`);
check(!existsSync(storeData), "with the normal app open, no data folder was made");
await stop(fromStore);
for (const { id } of fromInstaller())
  powershell(
    `$p = Get-Process -Id ${id} -ErrorAction SilentlyContinue; if ($p) { $p.CloseMainWindow() | Out-Null }; exit 0`,
  );
await delay(10_000);
await stop(fromInstaller);
write(normalData, "Cache/not-to-be-copied", "a cache\n");
const original = snapshot(normalData);
log(`the normal app's folder holds ${original.length} files`);

// 3. First start copies the data and opens the window on the saved server.
beat = undefined;
const opened = Date.now();
startStoreApp();
await until(() => beat, 180_000, "The Store app never loaded the saved server's page.");
// The window's first page load, not the app's own cookieless question whether the server is there.
// Only the first: the test page sets the cookie again when it is missing.
const load = requests.find((each) => each.at >= opened && each.document);
check(load?.url === "/", "the Store app's window loaded the server from the copied setup");
check(load?.cookie.includes("lares-normal=1"), "the window kept the normal app's session cookie");
await delay(30_000);
check(fromStore().length > 0 && Date.now() - beat.at < 5000, "the app was still running after 30s");
check(
  fromStore().some((each) => each.title === "Lares"),
  "the app shows its window",
);
screenshot("copied");
check(beat.update?.phase === "unsupported", "the app offers no update");
check(
  beat.update?.message === "The Microsoft Store updates Lares.",
  "it says the Store updates it",
);
check(beat.pageApps === false, "installing pages as apps is not offered");
for (const file of [
  "setup.json",
  "stack/.env",
  "computers/bot/notes.txt",
  "computers/bot/Cache/kept.txt",
])
  check(
    readFileSync(path.join(storeData, file), "utf8") ===
      readFileSync(path.join(normalData, file), "utf8"),
    `${file} was copied to ${storeData}`,
  );
check(!existsSync(path.join(storeData, "Cache", "not-to-be-copied")), "caches were not copied");
const changed = snapshot(normalData).filter((line) => !original.includes(line));
check(
  changed.length === 0 && snapshot(normalData).length === original.length,
  "the original folder is untouched",
);
log(
  `files Windows redirected into the package's private AppData: ${JSON.stringify(hidden().map((line) => line.split(" ")[0]))}`,
);
check(
  !hidden().some((line) => /setup\.json|Local State|stack[\\/]/.test(line)),
  "no Lares data is in the package's private AppData",
);

// 4. A link from the browser reaches the running app.
powershell("Start-Process 'lares://app/from-a-link'");
await until(
  () => requests.some((each) => each.url === "/app/from-a-link"),
  60_000,
  "The lares:// link did not reach the app.",
);
pass("a lares:// link opened in the running app");

// 5. The screen driver is the pinned file inside the package, and runs there.
const driver = path.join(
  info.location,
  "app",
  "resources",
  "screen-driver",
  SCREEN_DRIVER_RELEASES.win32.driver,
);
const driverHash = powershell(
  `(Get-FileHash -Algorithm SHA256 ${quote(driver)}).Hash`,
).toLowerCase();
check(
  driverHash === SCREEN_DRIVER_RELEASES.win32.driverSha256,
  "the package holds the pinned screen driver",
);
check(existsSync(path.join(path.dirname(driver), "LICENSE")), "with its licence");
const answer = path.join(evidence, "driver.txt");
powershell(
  "New-Item -Force -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock' | Out-Null; Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\AppModelUnlock' -Name AllowDevelopmentWithoutDevLicense -Value 1",
);
powershell(
  `Invoke-CommandInDesktopPackage -PackageFamilyName ${quote(info.family)} -AppId Lares -Command cmd.exe -Args ${quote(`/c ""${driver}" version > "${answer}" 2>&1"`)}`,
);
await until(
  () => existsSync(answer) && readFileSync(answer, "utf8").trim().length > 0,
  60_000,
  "The packaged screen driver did not run.",
);
const version = readFileSync(answer, "utf8").trim();
check(version.includes("1.0.2"), `the packaged screen driver runs: ${version.slice(0, 120)}`);

// 6. A second start keeps the folder it has.
await stop(fromStore);
write(storeData, "mine.txt", "written after the copy\n");
write(normalData, "later.txt", "written by the normal app after the copy\n");
beat = undefined;
startStoreApp();
await until(() => beat, 180_000, "The Store app did not open a second time.");
check(existsSync(path.join(storeData, "mine.txt")), "the existing folder was kept");
check(!existsSync(path.join(storeData, "later.txt")), "and not copied into again");
await stop(fromStore);

// 7. Uninstalling the package keeps the data.
const beforeUninstall = snapshot(storeData);
uninstall();
check(installed() === null, "the package was uninstalled");
check(
  JSON.stringify(snapshot(storeData)) === JSON.stringify(beforeUninstall),
  `uninstalling kept all ${beforeUninstall.length} files in ${storeData}`,
);

// 8. Someone with no earlier Lares: the data goes to the same folder.
rmSync(storeData, { recursive: true, force: true });
rmSync(normalData, { recursive: true, force: true });
install();
startStoreApp();
await until(
  () => fromStore().some((each) => each.title) && existsSync(path.join(storeData, "Local State")),
  180_000,
  "A first start with no earlier Lares did not open a window with its data in place.",
);
await delay(20_000);
screenshot("fresh");
check(fromStore().length > 0, "a fresh install opens and stays running");
check(!existsSync(path.join(normalData, "Local State")), "nothing went to the normal app's folder");
check(
  !hidden().some((line) => /Local State/.test(line)),
  "nothing is in the package's private AppData",
);
log(`fresh data folder: ${JSON.stringify(readdirSync(storeData))}`);
await stop(fromStore);
uninstall();
check(existsSync(path.join(storeData, "Local State")), "uninstalling kept the fresh data");

// 9. The Store copy first, the normal app later: the keys it made go to the normal app.
rmSync(storeData, { recursive: true, force: true });
rmSync(normalData, { recursive: true, force: true });
write(storeData, "setup.json", `${JSON.stringify({ mode: "existing", serverUrl: ORIGIN })}\n`);
write(storeData, "stack/.env", "ENCRYPTION_KEY=made-with-the-store-copy\n");
// Before the Store app starts: the installer closes any running Lares.
execFileSync(path.resolve(newInstaller), ["/S"]);
install();
const startNormalApp = () =>
  spawn(path.join(normalApp, "Lares.exe"), [], { detached: true, stdio: "ignore" }).unref();
beat = undefined;
startStoreApp();
await until(() => beat, 180_000, "The Store app did not open its own data.");
startNormalApp();
const refusal = () => fromInstaller().find((each) => each.title === "Lares can't start yet");
await until(refusal, 90_000, "The normal app did not say the Store copy is open.");
screenshot("store-copy-open");
const why = windowText(refusal().id);
check(why.includes("Another copy of Lares is open"), `the normal app says why: ${why}`);
check(!existsSync(path.join(normalData, "stack")), "and takes nothing while it is open");
await stop(fromInstaller);
await stop(fromStore);
const storeFiles = snapshot(storeData);
beat = undefined;
startNormalApp();
await until(() => beat, 180_000, "The normal app never loaded the Store copy's server.");
check(
  readFileSync(path.join(normalData, "stack/.env"), "utf8") ===
    readFileSync(path.join(storeData, "stack/.env"), "utf8"),
  "the normal app has the keys made with the Store copy",
);
await stop(fromInstaller);
check(
  JSON.stringify(snapshot(storeData)) === JSON.stringify(storeFiles),
  "the Store copy's folder is untouched",
);
uninstall();

log("passed");
process.exit(0);
