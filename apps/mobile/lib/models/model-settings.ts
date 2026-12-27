import { t } from "@lingui/core/macro";
import { Alert } from "react-native";

/** Models are set up on the computer, so the phone only says so. */
export function askToAddModel() {
  Alert.alert(t`Add a model in Lares on your computer first.`);
}
