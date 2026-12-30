import type { MeetingCalendarProvider, MeetingProvider } from "@lares/adapter-kit";
import type { BrowserMeetingDeps } from "../providers/meeting/browser/browser-meeting.js";

/** Select transports here; meeting and calendar services receive only their interfaces. */
export async function configuredMeetingProviders(
  source = process.env,
  computers?: Omit<BrowserMeetingDeps, "transcribe">,
): Promise<{
  meeting?: MeetingProvider;
  calendar?: MeetingCalendarProvider;
}> {
  const provider = source.MEETING_PROVIDER?.trim();
  if (!provider) {
    // With no paid provider, bots with real computers join from their own browser.
    const sandbox = computers?.sandbox.describe().id;
    if (!computers || sandbox === "fake" || sandbox === "none") return {};
    const [{ BrowserMeetingProvider }, { localVideoTranscriber }] = await Promise.all([
      import("../providers/meeting/browser/browser-meeting.js"),
      import("../media/video/video-words.js"),
    ]);
    const transcribe = localVideoTranscriber();
    return { meeting: new BrowserMeetingProvider({ ...computers, transcribe }) };
  }
  if (provider === "emulator") {
    if (source.NODE_ENV === "production") throw new Error("The meeting emulator is for local use");
    const [{ MeetingEmulator }, { RecallCalendarEmulator }] = await Promise.all([
      import("../providers/meeting/emulator/meeting-emulator.js"),
      import("../providers/meeting/recall/calendar-emulator.js"),
    ]);
    return { meeting: new MeetingEmulator(), calendar: new RecallCalendarEmulator().provider };
  }
  if (provider !== "recall") throw new Error("Unknown meeting provider");
  const { configuredRecallMeeting } = await import("../providers/meeting/recall/configuration.js");
  return configuredRecallMeeting(source);
}

export function configuredMeetingSpaces(provider: MeetingProvider, source = process.env) {
  const capabilities = provider.describe().capabilities;
  const listed = source.MEETING_SPACE_IDS?.trim();
  // Nothing is paid for per meeting when the bot's computer joins, so every Space may.
  if (capabilities.offline || listed === "*" || (capabilities.local && !listed)) {
    return undefined;
  }
  return new Set(
    source.MEETING_SPACE_IDS?.split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}
