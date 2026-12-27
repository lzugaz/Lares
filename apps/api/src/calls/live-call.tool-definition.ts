import type { RealtimeVoiceTool } from "@lares/adapter-kit";

export const LIVE_CALL_TOOLS: RealtimeVoiceTool[] = [
  {
    name: "ask_agent",
    description:
      "Hand the person's request to your working self, which has their tools, memory and files. It works while you keep talking.",
    parameters: {
      type: "object",
      properties: {
        request: {
          type: "string",
          description: "What they want, in their words, with any detail needed to do it.",
        },
      },
      required: ["request"],
      additionalProperties: false,
    },
  },
];
