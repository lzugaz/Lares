import type { ProductEvent, ThreadSnapshot } from "@lares/contracts";
import type { callChat } from "@lares/core";
import {
  errorStatus,
  isRunTerminalEvent,
  isThreadSnapshotEvent,
  reduceThreadSnapshot,
  runThreadSubscription,
} from "@lares/core";
import {
  newLogoAvatarActivitySource,
  openLogoAvatarActivityFeed,
  webLogoAvatarActivity,
} from "../bots/logo-avatar-activity.js";
import { recheckSessionOnUnauthorized, rpc } from "../query/rpc.js";

/** Live feed for the bot on the call, independent of whichever thread is on screen. */
export function watchCallThread(options: {
  chat: ReturnType<typeof callChat>;
  signal: AbortSignal;
  /** Whether this is still the call's feed. */
  isCurrent: () => boolean;
  current: () => ThreadSnapshot | null;
  commit: (next: ThreadSnapshot | null) => ThreadSnapshot | null;
  onRunFinished: (runId: string) => void;
  onEvent: (event: ProductEvent) => void;
  onUnauthorized: () => void;
}) {
  const { chat, signal, current, commit } = options;
  const avatarSource = newLogoAvatarActivitySource();
  let requestEpoch = 0;
  let acceptedEpoch = 0;
  const isCurrent = () => !signal.aborted && options.isCurrent();
  const load = async () => {
    if (!isCurrent()) return null;
    const request = ++requestEpoch;
    const next = await rpc.threads.get(chat, { signal });
    if (!isCurrent()) return null;
    const thread = current();
    if (request < acceptedEpoch) return thread;
    if (thread?.threadId === next.threadId && thread.cursor > next.cursor) return thread;
    acceptedEpoch = request;
    webLogoAvatarActivity.reconcile(next);
    return commit(next);
  };
  // The subscription stops retrying on a 401 and a stalled session lookup may never route to
  // sign-in, so the call ends on any refused request. A session that expires mid-stream arrives
  // as an error inside an HTTP 200, which the response hook never sees: recheck it here too.
  const endOnUnauthorized = (error: unknown): never => {
    if (errorStatus(error) === 401 && isCurrent()) {
      recheckSessionOnUnauthorized(401);
      options.onUnauthorized();
    }
    throw error;
  };
  const loadOrEnd = () => load().catch(endOnUnauthorized);
  async function* endOnUnauthorizedEvents(events: AsyncIterable<ProductEvent>) {
    try {
      yield* events;
    } catch (error) {
      endOnUnauthorized(error);
    }
  }
  const start = () =>
    void runThreadSubscription({
      signal,
      loadInitial: loadOrEnd,
      loadHead: () => rpc.threads.head(chat, { signal }).catch(endOnUnauthorized),
      refresh: loadOrEnd,
      currentSnapshot: current,
      subscribe: async (cursor, signal) =>
        endOnUnauthorizedEvents(
          await openLogoAvatarActivityFeed(avatarSource, current(), cursor, signal, () =>
            rpc.threads.subscribe({ ...chat, cursor }, { signal }),
          ).catch(endOnUnauthorized),
        ),
      beforeEvent: (event) => webLogoAvatarActivity.apply(avatarSource, event),
      applyEvent: (event) => {
        if (event.runId && isRunTerminalEvent(event)) options.onRunFinished(event.runId);
        if (isThreadSnapshotEvent(event)) commit(reduceThreadSnapshot(current(), event));
      },
      onEvent: options.onEvent,
    });
  return { load: loadOrEnd, start };
}
