import { execFile } from "node:child_process";
import { cpus } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { ElectronApplication } from "@playwright/test";
import { _electron as electron, expect, test } from "@playwright/test";
import type { BrowserWindow, Screen } from "electron";
import { build } from "esbuild";
import type { createActingOverlay } from "../src/main/live/acting-overlay.js";

// Click-through and capture exclusion are the operating system's doing, so only it can show them.
test.skip(process.platform !== "win32");
test.setTimeout(120_000);

type Mercury = {
  overlay: ReturnType<typeof createActingOverlay>;
  under: BrowserWindow;
  screen: Screen;
};
type Harness = typeof globalThis & { mercury: Mercury };

const desktop = path.resolve(import.meta.dirname, "..");

/** A real click of the mouse at a point in physical pixels. */
function click(x: number, y: number) {
  const script = `Add-Type -Name M -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);'
[W.M]::SetProcessDPIAware(); [W.M]::SetCursorPos(${x}, ${y}); [W.M]::mouse_event(2,0,0,0,[System.UIntPtr]::Zero); [W.M]::mouse_event(4,0,0,0,[System.UIntPtr]::Zero)`;
  return promisify(execFile)("powershell.exe", ["-NoProfile", "-Command", script]);
}

/** CPU the overlay's page and the drawing process take, as a percentage of one core. */
async function cpu(app: ElectronApplication, during: () => Promise<void>) {
  const read = () =>
    app.evaluate(({ app: electronApp, BrowserWindow }) => {
      const { under } = (globalThis as Harness).mercury;
      const overlay = BrowserWindow.getAllWindows().find((win) => win !== under);
      const pid = overlay?.webContents.getOSProcessId();
      const metrics = electronApp.getAppMetrics();
      const of = (match: (metric: (typeof metrics)[number]) => boolean) =>
        metrics.find(match)?.cpu.percentCPUUsage ?? 0;
      return { page: of((m) => m.pid === pid), gpu: of((m) => m.type === "GPU") };
    });
  await read();
  await during();
  const { page, gpu } = await read();
  // Electron reports a share of the whole machine; here, of one core.
  const cores = cpus().length;
  return { page: +(page * cores).toFixed(1), gpu: +(gpu * cores).toFixed(1), cores };
}

/** The colour of the captured screen just inside its left edge, where the border is. */
function edgeColour(app: ElectronApplication) {
  return app.evaluate(async ({ desktopCapturer, screen }) => {
    const { size, scaleFactor } = screen.getPrimaryDisplay();
    const [source] = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.round(size.width * scaleFactor),
        height: Math.round(size.height * scaleFactor),
      },
    });
    const image = source!.thumbnail;
    const { width, height } = image.getSize();
    const at = (Math.floor(height / 2) * width + 2) * 4;
    const [b, g, r] = image.toBitmap().subarray(at, at + 3);
    return { r: r!, g: g!, b: b! };
  });
}

for (const scale of [1, 1.5]) {
  test(`the frame and pointer at ${scale * 100}% scaling`, async () => {
    const info = test.info();
    const out = info.outputPath("harness.cjs");
    await build({
      entryPoints: [path.join(desktop, "e2e/mercury-overlay.main.ts")],
      outfile: out,
      bundle: true,
      platform: "node",
      format: "cjs",
      external: ["electron"],
    });
    const app = await electron.launch({
      args: [out, `--force-device-scale-factor=${scale}`],
      cwd: desktop,
    });
    try {
      await expect
        .poll(() => app.evaluate(() => Boolean((globalThis as Partial<Harness>).mercury)))
        .toBe(true);
      const idleWithout = await cpu(app, () => sleep(5_000));
      // As the Mercury box does while it is open, with work running.
      await app.evaluate(() => {
        const { overlay, screen } = (globalThis as Harness).mercury;
        overlay.hold("box", { where: () => screen.getPrimaryDisplay(), raise: () => {} });
        overlay.work("box", true);
      });
      await sleep(2_000);
      const idle = await cpu(app, () => sleep(5_000));
      const moving = await cpu(app, async () => {
        for (let i = 0; i < 10; i++) {
          await app.evaluate(
            (_electron, at) =>
              (globalThis as Harness).mercury.overlay.point({ x: 200 + at * 60, y: 300 }, true),
            i % 5,
          );
          await sleep(500);
        }
      });
      // What a step pays: the call that moves the pointer, which nothing waits on.
      const perCall = await app.evaluate(() => {
        const { overlay } = (globalThis as Harness).mercury;
        const before = performance.now();
        for (let i = 0; i < 100; i++) overlay.point({ x: 400, y: 300 }, false);
        return (performance.now() - before) / 100;
      });

      const page = app.windows().find((window) => window.url().includes("goo"))!;
      await sleep(1_500);
      const drawn = await page.evaluate(() => ({
        ratio: devicePixelRatio,
        frame: getComputedStyle(document.getElementById("frame")!).boxShadow,
        pointer: document.getElementById("drop")!.style.transform,
      }));
      await page.screenshot({ path: info.outputPath(`overlay-${scale}.png`) });

      const captured = await edgeColour(app);
      await app.evaluate(({ BrowserWindow }) => {
        const { under } = (globalThis as Harness).mercury;
        BrowserWindow.getAllWindows()
          .find((win) => win !== under)!
          .setContentProtection(false);
      });
      await sleep(1_000);
      // Shows the capture above would have caught the border had it not been left out.
      const unprotected = await edgeColour(app);

      // In the middle and on the border itself.
      const bounds = await app.evaluate(() => {
        const { screen } = (globalThis as Harness).mercury;
        const { bounds, scaleFactor } = screen.getPrimaryDisplay();
        return {
          width: Math.round(bounds.width * scaleFactor),
          height: Math.round(bounds.height * scaleFactor),
        };
      });
      await click(Math.round(bounds.width / 2), Math.round(bounds.height / 2));
      await click(2, Math.round(bounds.height / 2));
      await sleep(500);
      const under = app.windows().find((window) => !window.url().includes("goo"))!;
      const clicks = await under.evaluate(
        () => (window as unknown as { clicks: unknown[] }).clicks,
      );

      console.log(
        "mercury overlay",
        JSON.stringify({
          scale,
          idleWithout,
          idle,
          moving,
          perCall,
          drawn,
          captured,
          unprotected,
          clicks,
        }),
      );
      expect(drawn.ratio).toBe(scale);
      expect(drawn.frame).toContain("rgb(143, 28, 55)");
      // White but for the scaling of the capture: the wine red would be far off.
      expect(Math.min(captured.r, captured.g, captured.b)).toBeGreaterThan(240);
      expect(unprotected.g).toBeLessThan(150);
      expect(clicks).toHaveLength(2);
      expect(perCall).toBeLessThan(5);

      await app.evaluate(() => (globalThis as Harness).mercury.overlay.release("box"));
      await expect.poll(() => app.windows().length).toBe(1);
    } finally {
      await app.close();
    }
  });
}
