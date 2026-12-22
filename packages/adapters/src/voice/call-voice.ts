import type { PrismaClient } from "@lares/db";
import { kokoroSpeechUrl } from "../providers/voice/openai-compatible/kokoro-voice.js";

/** Whether a call to this person can be spoken: by the built-in voice, or one they connected. */
export async function hasCallVoice(
  prisma: Pick<PrismaClient, "userVoiceCredential">,
  userId: string,
): Promise<boolean> {
  if (kokoroSpeechUrl()) return true;
  const credential = await prisma.userVoiceCredential.findFirst({
    where: { userId },
    select: { id: true },
  });
  return Boolean(credential);
}
