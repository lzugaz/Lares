import { abortableDelay } from "@lares/core";
import { useEffect, useRef } from "react";
import { useAppForeground } from "../platform/app-foreground";

const WAITS_MS = [2_000, 5_000, 15_000, 30_000];

/**
 * Reads again, with growing waits, while the last load failed and the screen is in front. The live
 * stream already reloads when it reconnects; this covers a read that failed while it stayed up.
 * `read` answers true once it succeeded, which should also turn `failed` off.
 */
export function useLoadRetry(failed: boolean, read: () => Promise<boolean | undefined>): void {
  const foreground = useAppForeground();
  const readRef = useRef(read);
  readRef.current = read;
  useEffect(() => {
    if (!failed || !foreground) return;
    const stopped = new AbortController();
    void (async () => {
      for (let attempt = 0; ; attempt += 1) {
        await abortableDelay(WAITS_MS[Math.min(attempt, WAITS_MS.length - 1)]!, stopped.signal);
        if (stopped.signal.aborted || (await readRef.current()) === true) return;
      }
    })();
    return () => stopped.abort();
  }, [failed, foreground]);
}
