import type { Rectangle } from "electron";

/** The pill at rest, and the most the box ever grows to. */
const MIN_HEIGHT = 56;
const MAX_HEIGHT = 560;

/**
 * The box at the height its page asked for, within limits and keeping its bottom edge. Null for
 * anything that is not a height.
 */
export function boxBounds(
  current: Rectangle,
  wanted: unknown,
  workArea: Rectangle,
): Rectangle | null {
  if (typeof wanted !== "number" || !Number.isFinite(wanted)) return null;
  const height = Math.round(Math.min(Math.max(wanted, MIN_HEIGHT), MAX_HEIGHT, workArea.height));
  return {
    ...current,
    y: Math.max(workArea.y, current.y + current.height - height),
    height,
  };
}
