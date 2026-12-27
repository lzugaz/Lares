/**
 * The box's side of the shortcut: it listens as soon as it opens. While the shortcut stays down,
 * letting go sends; a tap leaves it listening until a pause. The release can come before the page
 * or the microphone is ready.
 */
export function createHeldTalk<Ready>(actions: {
  /** What listening waits for. */
  ready: () => Promise<Ready>;
  /** `held`: the shortcut is still down, so only letting go ends the turn. */
  listen: (ready: Ready, held: boolean) => void;
  /** Let go of after talking. */
  send: () => void;
  /** Only tapped: a pause ends the turn now. */
  tapped: () => void;
}) {
  let turn = 0;
  let down = false;
  let lifted = false;
  let listening = false;
  function stop() {
    turn += 1;
    down = false;
    listening = false;
  }
  return {
    /** The keys are down and have not been let go of. */
    down: () => down,
    /** The box was opened; `held` asks whether the shortcut is still down. */
    async opened(held?: () => Promise<boolean>) {
      stop();
      lifted = false;
      const mine = turn;
      const wasHeld = (await held?.()) ?? false;
      if (mine !== turn) return;
      down = wasHeld && !lifted;
      const ready = await actions.ready();
      if (mine !== turn) return;
      listening = true;
      actions.listen(ready, down);
    },
    released(send: boolean) {
      const talking = down && listening;
      down = false;
      lifted = true;
      if (talking) actions[send ? "send" : "tapped"]();
    },
    /** Something else took over: nothing starts, and the release that follows means nothing. */
    stop,
  };
}
