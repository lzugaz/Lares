import { ClientError } from "../primitives/client-error.js";

const PRIVACY_MODE_CODE = "PRIVACY_MODE";

/** The refusal for something that would send a privacy-mode account's data off this computer. */
export class PrivacyModeError extends ClientError {
  constructor(what: string) {
    super(
      "BAD_REQUEST",
      `Privacy mode is on, so ${what} is unavailable. Turn it off in Settings to use it.`,
      PRIVACY_MODE_CODE,
    );
    this.name = "PrivacyModeError";
  }
}
