/*
 * Holds the page at the top while the hero spill plays, so the pour is seen before the page moves.
 * Lenis is stopped (overflow hidden on html); wheel, touch and scroll keys are also swallowed
 * because overflow alone does not stop every touch or keyboard scroll. A hard timer, a hidden
 * tab, a blur, or a click on any link or button always lets go, so the page can never stick.
 */

export type HoldControls = { stop: () => void; start: () => void; toTop: () => void };

const SCROLL_KEYS = new Set([
  "ArrowDown",
  "ArrowUp",
  "PageDown",
  "PageUp",
  " ",
  "Home",
  "End",
  "Spacebar",
]);

export type ScrollHold = { hold: (maxMs: number) => void; release: () => void };

export function createScrollHold(c: HoldControls): ScrollHold {
  let active = false;
  let timer = 0;
  const html = document.documentElement;

  const block = (e: Event) => {
    if (e.cancelable) e.preventDefault();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("input, textarea, select, [contenteditable]")) return;
    if (SCROLL_KEYS.has(e.key)) block(e);
  };
  // Anything the visitor actively clicks wins: let go first, then the normal handler runs.
  const onClick = (e: Event) => {
    if ((e.target as HTMLElement | null)?.closest("a, button, [role=button]")) release();
  };
  const onHide = () => {
    if (document.visibilityState === "hidden") release();
  };

  function release() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    html.classList.remove("spill-hold");
    removeEventListener("wheel", block);
    removeEventListener("touchmove", block);
    removeEventListener("keydown", onKey);
    removeEventListener("blur", release);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("visibilitychange", onHide);
    c.start();
  }

  function hold(maxMs: number) {
    if (active) return;
    active = true;
    c.stop();
    // Drop the delta of the scroll that started the spill, so release does not jump.
    c.toTop();
    html.classList.add("spill-hold");
    addEventListener("wheel", block, { passive: false });
    addEventListener("touchmove", block, { passive: false });
    addEventListener("keydown", onKey);
    addEventListener("blur", release);
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onHide);
    timer = window.setTimeout(release, maxMs);
  }

  return { hold, release };
}
