import { app, BrowserWindow, screen } from "electron";
import { boxBounds } from "../src/main/ask-screen/box-bounds.js";
import { createActingOverlay } from "../src/main/live/acting-overlay.js";

const PILL = `<!doctype html><body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:flex-end;background:transparent"><div style="height:56px;border-radius:29px;background:#efe9e1;border:1px solid #999;-webkit-app-region:drag"></div>`;
void app.whenReady().then(async () => {
  const under = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false });
  await under.loadURL("data:text/html,<body style='background:%23508bb0'>");
  const box = new BrowserWindow({ width: 440, height: 260, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, webPreferences: { backgroundThrottling: false } });
  box.setAlwaysOnTop(true, "screen-saver");
  await box.loadURL(`data:text/html,${encodeURIComponent(PILL)}`);
  const { workArea } = screen.getPrimaryDisplay();
  box.setBounds({ x: Math.round(workArea.x + (workArea.width - 440) / 2), y: workArea.y + workArea.height - 260 - 24, width: 440, height: 260 });
  box.show();
  box.focus();
  const overlay = createActingOverlay("win32");
  overlay.hold("box", { where: () => (box.isVisible() ? screen.getPrimaryDisplay() : null), raise: () => box.moveTop() });
  const size = (h: number) => {
    box.setBounds(boxBounds(box.getBounds(), h, workArea)!);
    return box.getBounds();
  };
  Object.assign(globalThis, { pill: { box, overlay, size, workArea, all: () => BrowserWindow.getAllWindows() } });
});
