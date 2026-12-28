import type { ScreenHeaderAction } from "./screen-header";

let _recorded: ScreenHeaderAction | null = null;

/** Records a screen's trailing header button, for tests that render screens without a navigator. */
export function useScreenHeader({ action }: { title?: string; action?: unknown }) {
  _recorded = (action as ScreenHeaderAction | null | undefined) ?? null;
}
