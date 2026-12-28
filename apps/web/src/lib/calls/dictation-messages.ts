import type { DesktopHearingReport } from "@lares/contracts";
import { withoutSendWord } from "@lares/core";
import { bestEffort } from "@lares/logging/best-effort";
import { t } from "@lingui/core/macro";
import { desktopBridge } from "../platform/desktop.js";
import { errorText } from "../query/user-error";

/** In the desktop app without a system recognizer, only a provider can turn speech into text. */
export function noTranscriberMessage(): string {
  return t`Nothing here can turn speech into text. Connect a voice provider that transcribes, or type instead.`;
}

/** A microphone that would not open, with the one thing that fixes it. */
export function microphoneError(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return t`No microphone was found. Connect one, or type instead.`;
  if (name === "NotAllowedError" || name === "SecurityError")
    return t`Allow the microphone in your computer's privacy settings, or type instead.`;
  if (name === "NotReadableError")
    return t`The microphone could not start. Close other apps that use it, or type instead.`;
  return errorText(error, t`Microphone failed`);
}

/** Why no words came: no sound at all, or nothing in it loud or clear enough to be speech. */
export function unheard(flat: boolean, microphone: string) {
  if (!flat)
    return {
      status: "idle" as const,
      transcript: "",
      error: t`Nothing was heard clearly. Speak closer or turn the microphone up, or type instead.`,
    };
  return {
    status: "idle" as const,
    transcript: "",
    silentMicrophone: true,
    error: microphone
      ? t`No sound is coming from ${microphone}. Choose another microphone, or type instead.`
      : t`No sound is coming from the microphone. Choose another one, or type instead.`,
  };
}

/** Why a turn went as it did: levels and states only, never audio, words or device names. */
export function logHearing(report: DesktopHearingReport): void {
  const logged = desktopBridge()?.askScreen?.timing?.("heard", report);
  if (logged) void bestEffort("log how listening went", logged);
}

/** Whether words need no pause after them: a whole request, or one ended with the send word. */
export function endsAtOnce(
  complete: ((text: string) => boolean) | undefined,
  words: readonly string[],
) {
  return (text: string) => Boolean(complete?.(text)) || withoutSendWord(text, words) !== null;
}

/** What, said after a request, sends it without waiting for a pause. */
export function sendWords(): string[] {
  return ["send", "send it", t({ message: "send", context: "spoken word that ends a request" })];
}
