import { CONNECT_CREDENTIAL_PROXY } from "../../credential-proxy/credential-proxy.tool-definition.js";

/**
 * Built-in tools whose work leaves this computer: the web, hosted media and paid services, email,
 * phone and cross-owner agent messaging, cloud agents and app sign-ins. Privacy mode withholds
 * them from the model, and the dispatcher refuses them if a runtime names one anyway. Computer
 * tools are not listed: they are withheld when the computer itself is not local. Connector and
 * MCP tools are filtered by the connector registry, which sees each server's address.
 */
const ONLINE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "web_search",
  "web_fetch",
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "send_email",
  "read_email",
  "delete_email",
  "claim_email_address",
  "generate_image",
  "generate_video",
  "service_call",
  "paid_request",
  "request_purchase",
  "purchase_status",
  CONNECT_CREDENTIAL_PROXY,
  "connect_app",
  "contact_owner",
  "call_user",
  "end_call",
  "join_meeting",
  "place_call",
  "read_phone_call",
  "connect_agent",
  "respond_agent_connection",
  "message_agent",
]);

export function isOnlineTool(name: string): boolean {
  return ONLINE_TOOL_NAMES.has(name) || name.startsWith("cloud_agent_");
}
