import type { BrowserWindow } from "electron";

/**
 * Lets real clicks fall through this app's floating windows, which sit above every other one and
 * would take a click meant for the app beneath them.
 */
export async function clearOfWindows<T>(
  windows: readonly (BrowserWindow | null)[],
  work: () => Promise<T>,
): Promise<T> {
  const over = windows.filter(
    (win): win is BrowserWindow => win !== null && !win.isDestroyed() && win.isVisible(),
  );
  for (const win of over) win.setIgnoreMouseEvents(true);
  try {
    return await work();
  } finally {
    for (const win of over) if (!win.isDestroyed()) win.setIgnoreMouseEvents(false);
  }
}
