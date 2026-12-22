import type { ThreadSnapshot } from "@lares/contracts";
import { isThreadSnapshotEvent, reduceThreadSnapshot, runThreadSubscription } from "@lares/core";
import { useEffect, useState } from "react";
import { rpc } from "../../lib/query/rpc";

/** One bot's chat, kept live while the box is open: just enough to stream an answer. */
export function useAskThread(botId: string | null): ThreadSnapshot | null {
  const [thread, setThread] = useState<ThreadSnapshot | null>(null);
  useEffect(() => {
    setThread(null);
    if (!botId) return;
    const controller = new AbortController();
    const { signal } = controller;
    let snapshot: ThreadSnapshot | null = null;
    const commit = (next: ThreadSnapshot | null) => {
      snapshot = next;
      if (!signal.aborted) setThread(next);
      return next;
    };
    const load = async () => commit(await rpc.threads.get({ botId }, { signal }));
    void runThreadSubscription({
      signal,
      loadInitial: load,
      loadHead: () => rpc.threads.head({ botId }, { signal }),
      refresh: load,
      currentSnapshot: () => snapshot,
      subscribe: async (cursor, subscribeSignal) =>
        rpc.threads.subscribe({ botId, cursor }, { signal: subscribeSignal }),
      applyEvent: (event) => {
        if (isThreadSnapshotEvent(event)) commit(reduceThreadSnapshot(snapshot, event));
      },
      onEvent: () => undefined,
    });
    return () => controller.abort();
  }, [botId]);
  return thread;
}
