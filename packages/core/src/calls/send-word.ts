/** Words before "send" that make it part of what was asked: "click, send", "write hello, send". */
const PART_OF_REQUEST =
  /(?:^(?:type|write|say|enter)\b|\b(?:click|press|hit|tap|and|then|the|to|a|on)$)/iu;

/**
 * What was said without the word that ends it, or null when the word is not that. It counts only
 * after a pause, which a transcriber writes as punctuation, so when unsure the word is kept.
 */
export function withoutSendWord(text: string, words: readonly string[]): string | null {
  const said = text.trim().replace(/[\s.!?…。！？]+$/u, "");
  const lower = said.toLowerCase();
  for (const word of [...words].sort((a, b) => b.length - a.length)) {
    if (!word || !lower.endsWith(word.toLowerCase())) continue;
    const before = said.slice(0, -word.length).trimEnd();
    if (!/[,.!?;:…、，。！？؟،]$/u.test(before)) continue;
    const request = before.replace(/[\s,;:、，،]+$/u, "");
    if (!request || PART_OF_REQUEST.test(request.replace(/[.!?…。！？؟]+$/u, ""))) return null;
    return request;
  }
  return null;
}
