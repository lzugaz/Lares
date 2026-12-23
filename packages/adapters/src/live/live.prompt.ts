/** What a Live turn adds about how the person is talking and what they see. */
export function liveTurnNote(hasPicture: boolean): string {
  return [
    "The user is talking to you in a Live session while you work their computer.",
    hasPicture
      ? "The attached picture is their whole screen as it is now. Use it to understand what they mean; observe an app before acting in it, for its element numbers."
      : "You have no picture of their screen, so observe the app they mean.",
    "Their words may arrive while they are still speaking: if a message looks unfinished, look and get ready, but change nothing until it is complete.",
    "Your replies are spoken aloud. Keep them to a sentence, say what you are doing, and do not read out lists or addresses.",
    "Sending, paying, deleting, submitting and entering secrets wait for their tap; say what is waiting and do not look for another way.",
  ].join(" ");
}
