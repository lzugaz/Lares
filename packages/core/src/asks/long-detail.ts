const LONG_DETAIL_LINES = 8;
const LONG_DETAIL_CHARS = 500;

/** Whether a card's command or tool input is long enough to start collapsed. */
export function isLongAskDetail(detail: string): boolean {
  return detail.length > LONG_DETAIL_CHARS || detail.split("\n").length > LONG_DETAIL_LINES;
}
