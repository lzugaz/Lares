import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { _electron as electron, expect, test } from "@playwright/test";
import { build } from "esbuild";

test.setTimeout(120_000);
const root = path.resolve(import.meta.dirname, "..");
// biome-ignore lint/suspicious/noExplicitAny: a throwaway check
type G = any;
for (const scale of [1, 1.5])
  test(`pill ${scale}`, async () => {
    const info = test.info();
    const out = info.outputPath("h.cjs");
    await build({ entryPoints: [path.join(root, "e2e/mercury-pill-check.main.ts")], outfile: out, bundle: true, platform: "node", format: "cjs", external: ["electron"] });
    const app = await electron.launch({ args: [out, `--force-device-scale-factor=${scale}`], cwd: root });
    const shot = (name: string) => {
      const file = info.outputPath(`${name}.jpg`);
      execFileSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Name D -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [W.D]::SetProcessDPIAware(); Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}',[System.Drawing.Imaging.ImageFormat]::Jpeg)`]);
      console.log(`SHOT ${name}-${scale} ${readFileSync(file).toString("base64")}`);
    };
    await expect.poll(() => app.evaluate(() => Boolean((globalThis as G).pill))).toBe(true);
    await sleep(2500);
    const read = (h: number) => app.evaluate((_e, n) => (globalThis as G).pill.size(n), h);
    const area = await app.evaluate(() => (globalThis as G).pill.workArea);
    const bounds = [await read(58), await read(200), await read(58), await read(88)];
    console.log("PILL", scale, JSON.stringify({ area, bounds }));
    await app.evaluate(() => (globalThis as G).pill.all().forEach((w: G) => w.setContentProtection(false)));
    await read(58);
    await sleep(1000);
    shot("open");
    await app.evaluate(() => (globalThis as G).pill.box.setContentProtection(true));
    await sleep(1000);
    shot("protected");
    await app.evaluate(() => (globalThis as G).pill.box.hide());
    await app.evaluate(() => (globalThis as G).pill.overlay.release("box"));
    await sleep(500);
    const left = await app.evaluate(() => (globalThis as G).pill.all().length);
    console.log("LEFT", left);
    await app.close();
    for (const [i, h] of [58, 200, 58, 88].entries()) {
      expect(bounds[i].height).toBe(h);
      expect(bounds[i].y + h).toBe(area.y + area.height - 24);
    }
    expect(left).toBe(2);
  });
