import type { ConnectorTool } from "@lares/adapter-kit";
import { z } from "zod";

export const READ_MEETING_TRANSCRIPT = "read_meeting_transcript";

export const meetingTranscriptArgs = z.object({
  meeting_id: z.string().min(1).max(128).optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  before: z
    .object({ ended_at: z.iso.datetime(), meeting_id: z.string().min(1).max(128) })
    .optional(),
});

export const meetingTranscriptTool: ConnectorTool = {
  name: READ_MEETING_TRANSCRIPT,
  description:
    "Read a meeting transcript when the user asks about what was said. Pass meeting_id from recent_bot_meetings or a list result. For more transcript text, pass next_offset as offset. To find earlier meetings, omit meeting_id to list shared transcripts, then pass next_before as before to continue the list.",
  inputSchema: z.toJSONSchema(meetingTranscriptArgs, { io: "input" }),
  readOnly: true,
};

export const JOIN_MEETING = "join_meeting";
export const LEAVE_MEETING = "leave_meeting";

export const joinMeetingArgs = z.object({ link: z.string().min(1).max(2_000) });

export const meetingTools: ConnectorTool[] = [
  {
    name: JOIN_MEETING,
    description:
      "Join a meeting to take notes, only when the user asks you to in this chat and their message holds the link. You join as a listening guest named as a note taker; someone in the meeting has to let you in. Afterwards your summary and to-do list arrive in this chat. The user approves every join.",
    inputSchema: {
      type: "object",
      properties: {
        link: { type: "string", description: "The meeting link from the user's message." },
      },
      required: ["link"],
    },
  },
  {
    name: LEAVE_MEETING,
    description: "Leave the meeting you are in, when the user asks.",
    inputSchema: { type: "object", properties: {} },
  },
];
