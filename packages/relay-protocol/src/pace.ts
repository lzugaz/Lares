/**
 * The relay closes a phone that sends more than its budget (32 MiB each 10 seconds), so a large
 * upload is sent at a steady rate under it. Order is kept: the channel numbers its messages.
 */
const BYTES_PER_SECOND = 2 * 1024 * 1024;
/** What goes at once after a quiet spell. With the rate, at most 24 MiB in any 10 seconds. */
const BURST_BYTES = 4 * 1024 * 1024;

export function paced(send: (bytes: Uint8Array) => void, now: () => number = Date.now) {
  const queue: Uint8Array[] = [];
  let allowance = BURST_BYTES;
  let last = now();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function drain() {
    timer = undefined;
    const at = now();
    allowance = Math.min(BURST_BYTES, allowance + ((at - last) * BYTES_PER_SECOND) / 1000);
    last = at;
    while (queue.length) {
      const next = queue[0]!;
      if (next.length > allowance) {
        const wait = Math.ceil(((next.length - allowance) * 1000) / BYTES_PER_SECOND);
        timer = setTimeout(drain, wait);
        return;
      }
      allowance -= next.length;
      queue.shift();
      send(next);
    }
  }

  return {
    send(bytes: Uint8Array) {
      queue.push(bytes);
      if (timer === undefined) drain();
    },
    stop() {
      clearTimeout(timer);
      queue.length = 0;
    },
  };
}
