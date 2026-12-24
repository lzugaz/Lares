/**
 * Setup hints for OAuth authorization servers that require a pre-registered client
 * instead of supporting Dynamic Client Registration (RFC 7591).
 *
 * Keyed strictly by the discovered OAuth authorization server's origin so setup
 * guidance stays protocol-driven rather than matching plugin or server names.
 */
export type McpOAuthIssuerHint = {
  /** Human-readable provider name used in links and labels. */
  name: string;
  /** Console URL where a user can register a web OAuth client. */
  helpUrl: string;
  /** Whether the authorization server requires a client secret for web clients. */
  requiresClientSecret: boolean;
  /** It refuses to sign people in inside an app's own window, so a desktop app opens the browser. */
  systemBrowser?: true;
  /** Extra authorization parameters applied by default when none were entered. */
  defaultAuthorizationParams?: string;
};

/** Step-by-step client setup for the built-in servers that need one, and for any other issuer. */
export const MCP_OAUTH_CLIENT_GUIDE_URL =
  "https://github.com/lzugaz/lares/blob/main/docs/self-host-integrations.md#servers-that-need-your-own-oauth-client";

/**
 * Where a desktop app takes a sign-in back: its sign-in window reads the code from the
 * navigation, or it listens here while the browser signs in. RFC 8252 has servers accept any
 * port on a loopback redirect, but a client registered by hand must list this exact address.
 */
export const MCP_LOOPBACK_REDIRECT_URI = "http://127.0.0.1:53682/callback";

const KNOWN_OAUTH_ISSUERS = new Map<string, McpOAuthIssuerHint>([
  [
    "https://accounts.google.com",
    {
      name: "Google",
      helpUrl:
        "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true",
      requiresClientSecret: true,
      systemBrowser: true,
      defaultAuthorizationParams: "access_type=offline&prompt=consent",
    },
  ],
  [
    "https://mcp.slack.com",
    { name: "Slack", helpUrl: "https://api.slack.com/apps", requiresClientSecret: true },
  ],
  [
    "https://mcp.hubspot.com",
    {
      name: "HubSpot",
      helpUrl: "https://app.hubspot.com/l/mcp-auth-apps/",
      requiresClientSecret: true,
    },
  ],
  [
    "https://app.asana.com",
    { name: "Asana", helpUrl: "https://app.asana.com/0/my-apps", requiresClientSecret: true },
  ],
]);

/** Returns setup hints for a discovered OAuth authorization server URL, if known. */
export function mcpOAuthIssuerHint(
  authorizationServer: string | null | undefined,
): McpOAuthIssuerHint | undefined {
  const trimmed = authorizationServer?.trim();
  if (!trimmed || !URL.canParse(trimmed)) return undefined;
  return KNOWN_OAUTH_ISSUERS.get(new URL(trimmed).origin);
}
