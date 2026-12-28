import { describe, expect, it } from "vitest";
import { withoutSendWord } from "./send-word.js";

const words = ["send", "send it", "enviar", "送信"];

describe("withoutSendWord", () => {
  it("takes the word off a request it was said after", () => {
    for (const [said, request] of [
      ["Open YouTube, send.", "Open YouTube"],
      ["Open YouTube. Send it.", "Open YouTube."],
      ["abre YouTube, enviar", "abre YouTube"],
      ["YouTubeを開いて、送信。", "YouTubeを開いて"],
    ])
      expect(withoutSendWord(said!, words), said).toBe(request);
  });

  it("keeps the word where it belongs to the request, or may", () => {
    for (const said of [
      "click send",
      "press send",
      "hit the send button",
      "send an email to Sam",
      "write hello and send",
      "write hello, send",
      "click, send",
      "open YouTube send",
      "Send.",
      "send it",
      "",
    ])
      expect(withoutSendWord(said, words), said).toBeNull();
  });
});
