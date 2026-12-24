import { CalendarAccountConnector } from "../../providers/integration/caldav/calendar-account-connector.js";
import { EmailAccountConnector } from "../../providers/integration/imap/email-account-connector.js";
import type { AccountConnectorDeps } from "./account-connector.js";

/** Built in and on every install: they reach only the person's own mail and calendar servers. */
export function createAccountConnectors(deps: AccountConnectorDeps) {
  return [new EmailAccountConnector(deps), new CalendarAccountConnector(deps)];
}
