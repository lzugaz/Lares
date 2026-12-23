/** Tool results `connect_app` returns when the app is not in the connector catalog. */
export const CONNECT_APP_TOKEN_NEXT_STEP =
  "A known MCP server exists but takes an access token the user creates themselves. Tell them where to get one and that it is added under Settings > Integrations; do not ask for the token in chat.";

export const CONNECT_APP_NOT_FOUND_MESSAGE =
  "Lares has no connector for this app. Tell the user plainly, then offer what fits: if they have an MCP server for it, they can give you its URL for add_mcp_server or add it under Settings > Integrations; or sign in to the app's website in your sandbox browser, a request_secret for an API key if the app has an API, or the user exporting or uploading the data as a file.";

export const CONNECT_APP_CAPABILITY_NEXT_STEP =
  "Several apps provide this. Call ask_user with these apps as the options, then call connect_app with the one the user picks.";

export const CONNECT_APP_READY_MESSAGE =
  "This app is already connected and its tools are available.";

export const CONNECT_APP_UNFINISHED_NEXT_STEP =
  "This app is added but not ready for you. Say so plainly and ask the user to sign in to it, or turn it on for you, under Settings > Integrations.";
