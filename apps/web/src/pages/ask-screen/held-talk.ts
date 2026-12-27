/**
 * The box's side of a held shortcut: listen while it is down, and on release send or drop. The
 * release can come before the page or the microphone is ready, and then nothing starts.
 */
export function createHeldTalk<Ready>(actions: {
  /** What listening waits for. */
  ready: () => Promise<Ready>;
  listen: (ready: Ready) => void;
  send: () => void;
  drop: () => void;
}) {
  let turn = 0;
  let down = false;
  function stop() {
    turn += 1;
    down = false;
  }
  return {
    /** The keys are down and have not been let go of. */
    down: () => down,
    /** The box was opened; `held` asks whether the shortcut is still down. */
    async opened(held: () => Promise<boolean>) {
      stop();
      const mine = turn;
      if (!(await held()) || mine !== turn) return;
      down = true;
      const ready = await actions.ready();
      if (mine === turn) actions.listen(ready);
    },
    released(send: boolean) {
      const was = down;
      stop();
      if (was) actions[send ? "send" : "drop"]();
    },
    /** Something else took over: the release that follows means nothing. */
    stop,
  };
}
