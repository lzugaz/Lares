import type { ConnectorTool } from "@lares/adapter-kit";

export const LIST_MODELS = "list_models";

export const listModelsTool: ConnectorTool = {
  name: LIST_MODELS,
  description:
    "List the models available here: those installed on this machine's local engine (size, whether it is the main model, whether it fits this hardware) and the hosted connections the account has, by name. Use it to answer which models exist or to suggest a better one for a task. Read-only: it cannot switch models; the user does that in settings.",
  inputSchema: { type: "object", properties: {} },
  readOnly: true,
};
