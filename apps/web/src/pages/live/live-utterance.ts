/** How long a half-said request must stand unchanged before the bot starts on it. */
export const LIVE_SETTLE_MS = 700;
/** Fewer words than this say too little to start on. */
const MIN_EARLY_WORDS = 3;

const wordsOf = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/**
 * One spoken request, heard word by word. The bot gets it as soon as it holds still, and
 * whatever the person added by the time they stopped talking follows.
 */
export function createLiveUtterance(send: (text: string, kind: "start" | "more") => void) {
  let sent = "";
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clear() {
    clearTimeout(timer);
    timer = undefined;
  }

  return {
    interim(text: string) {
      clear();
      if (sent || wordsOf(text).length < MIN_EARLY_WORDS) return;
      timer = setTimeout(() => {
        sent = text.trim();
        send(sent, "start");
      }, LIVE_SETTLE_MS);
    },
    final(text: string) {
      clear();
      const said = text.trim();
      const early = sent;
      sent = "";
      if (!said) return;
      if (!early) return send(said, "start");
      // The recognizer may re-case or repunctuate what it already reported, so count words.
      const rest = wordsOf(said).slice(wordsOf(early).length).join(" ");
      if (rest) send(rest, "more");
    },
    reset() {
      clear();
      sent = "";
    },
  };
}
