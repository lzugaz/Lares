import type { ConnectorTool } from "@lares/adapter-kit";

export const SHOPPING_STATUS = "shopping_status";

export const SHOPPING_STATUS_OUTSIDE_ERROR =
  "Spending is available only in a conversation with the owner.";

export const shoppingStatusTool: ConnectorTool = {
  name: SHOPPING_STATUS,
  description:
    "Read the user's spending limits, what counts against them, recent payments and price watches. Payments are the ones the user approved through Lares, not a bank statement: the shop may have charged differently. A null limit is not set. Read-only: nothing can change a limit.",
  inputSchema: { type: "object", properties: {} },
  readOnly: true,
};
