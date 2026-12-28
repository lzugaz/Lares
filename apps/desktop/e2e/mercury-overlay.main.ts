/** A window to click on and Mercury's overlay over it, for mercury-overlay.spec.ts to measure. */
import { app, BrowserWindow, screen } from "electron";
import { createActingOverlay } from "../src/main/live/acting-overlay.js";

const PAGE = `<!doctype html><body style="margin:0;height:100vh;background:#fff"><script>
window.clicks = [];
addEventListener("mousedown", (event) => window.clicks.push([event.screenX, event.screenY]));
</script>`;

void app.whenReady().then(async () => {
  const overlay = createActingOverlay("win32");
  const under = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false });
  await under.loadURL(`data:text/html,${encodeURIComponent(PAGE)}`);
  under.focus();
  Object.assign(globalThis, { mercury: { overlay, under, screen } });
});
