const LONG_DETAIL_LINES = 8;
const LONG_DETAIL_CHARS = 500;

/** Whether a card's command or tool input is long enough to start collapsed. */
export function isLongAskDetail(detail: string): boolean {
  return detail.length > LONG_DETAIL_CHARS || detail.split("\n").length > LONG_DETAIL_LINES;
}

/**
 * An approval's detail split into the everyday sentence that leads it and the command or tool input
 * after it, which starts folded away. Without a reason, all of it is technical.
 */
export function askDetailParts(block: { detail?: string; reason?: string }): {
  reason?: string;
  technical: string;
} {
  const detail = block.detail ?? "";
  const { reason } = block;
  if (!reason || !detail.startsWith(reason)) return { technical: detail };
  return { reason, technical: detail.slice(reason.length).trim() };
}
