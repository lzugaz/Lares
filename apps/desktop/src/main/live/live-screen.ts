import type { HostScreen, HostScreenPoint } from "@lares/adapters/host-screen";
import { HostScreenError } from "@lares/adapters/host-screen";
import type { Takeover } from "./live-takeover.js";

const LIVE_TAKEN_OVER_MESSAGE =
  "The user took back the mouse and keyboard, so nothing more was done. Stop, and wait for them to say what next.";

interface LiveControls {
  /** Watches over the running Live session; null while Live is off. */
  current(): Takeover | null;
  /** Called around a batch that presses Escape, which would otherwise end Live. */
  pressingEscape<T>(action: () => Promise<T>): Promise<T>;
}

/**
 * The computer's screen as bots reach it, with Live's say on top: no action runs once the person
 * has taken over, and pointing draws on their screen.
 */
export function liveHostScreen(
  screen: HostScreen,
  controls: LiveControls,
  point: (mark: HostScreenPoint) => Promise<void>,
): HostScreen {
  const { apps, run } = screen;
  const isEscape = (key: string) => /^esc(ape)?$/i.test(key);
  return {
    ...(apps && { apps: (scope) => apps(scope) }),
    ...(run && {
      // The person asked for these steps themselves just now, so they are not a takeover either.
      run: (scope, steps) => {
        const takeover = controls.current();
        const all = () => run(scope, steps);
        const during = () => (takeover ? takeover.during(all) : all());
        return steps.some((step) => step.kind === "key" && isEscape(step.key))
          ? controls.pressingEscape(during)
          : during();
      },
    }),
    observe: (scope, app, options) => screen.observe(scope, app, options),
    act(scope, app, actions) {
      const takeover = controls.current();
      const before = takeover?.takeovers();
      const during = <T>(action: () => Promise<T>) =>
        takeover ? takeover.during(action) : action();
      const run = () =>
        during(() =>
          screen.act(
            {
              ...scope,
              guard: () => {
                const current = controls.current();
                // Live stopping, or a takeover since the batch began, ends the batch for good.
                const interrupted =
                  takeover && (current !== takeover || takeover.takeovers() !== before);
                if (interrupted || current?.paused())
                  throw new HostScreenError(LIVE_TAKEN_OVER_MESSAGE);
              },
            },
            app,
            actions,
          ),
        );
      const escapes = actions.some((action) => action.kind === "key" && isEscape(action.key));
      return escapes ? controls.pressingEscape(run) : run();
    },
    point,
    close: () => screen.close(),
  };
}
