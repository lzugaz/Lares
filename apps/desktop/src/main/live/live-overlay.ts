import type { HostScreenPoint } from "@lares/adapters/host-screen";

const RING = 56;
const COLOR = "#f97316";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** One ring or arrow, and the bot's few words beside it. */
function drawn(mark: HostScreenPoint, size: { width: number; height: number }): string {
  const x = Math.round((mark.x / 1000) * size.width);
  const y = Math.round((mark.y / 1000) * size.height);
  // The label sits on whichever side of the mark has room.
  const left = x > size.width / 2;
  const top = y > size.height / 2;
  const shape =
    mark.shape === "arrow"
      ? `<svg width="72" height="72" style="left:${left ? x - 72 : x}px;top:${top ? y - 72 : y}px"><path d="${arrowPath(left, top)}" fill="none" stroke="${COLOR}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></svg>`
      : `<div class="ring" style="left:${x - RING / 2}px;top:${y - RING / 2}px"></div>`;
  const offset = mark.shape === "arrow" ? 76 : RING / 2 + 8;
  const label = `<div class="label" style="${left ? "right" : "left"}:${(left ? size.width - x : x) + 8}px;${top ? "bottom" : "top"}:${(top ? size.height - y : y) + offset}px">${escapeHtml(mark.label)}</div>`;
  return `${shape}${label}`;
}

/** The page the click-through overlay shows. */
export function liveOverlayUrl(
  marks: readonly HostScreenPoint[],
  size: { width: number; height: number },
): string {
  const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;overflow:hidden;background:transparent}
svg,div{position:absolute}
.ring{width:${RING}px;height:${RING}px;box-sizing:border-box;border:5px solid ${COLOR};border-radius:50%;box-shadow:0 0 0 2px #fff}
.label{font:600 14px system-ui,sans-serif;color:#fff;background:#1c1917;border-radius:8px;padding:6px 10px;white-space:nowrap}
</style>${marks.map((mark) => drawn(mark, size)).join("")}`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** An arrow whose head is at the corner nearest the marked spot. */
function arrowPath(left: boolean, top: boolean): string {
  const tip = { x: left ? 68 : 4, y: top ? 68 : 4 };
  const tail = { x: left ? 4 : 68, y: top ? 4 : 68 };
  const stepX = left ? -24 : 24;
  const stepY = top ? -24 : 24;
  return `M${tail.x} ${tail.y}L${tip.x} ${tip.y}M${tip.x + stepX} ${tip.y}L${tip.x} ${tip.y}L${tip.x} ${tip.y + stepY}`;
}
