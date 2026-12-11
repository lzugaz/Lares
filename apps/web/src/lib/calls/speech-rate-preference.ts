import { speechRatePreference } from "@lares/core";
import { createStoredPreference } from "../preferences/stored-preference";

export const speechRate = createStoredPreference(speechRatePreference);
