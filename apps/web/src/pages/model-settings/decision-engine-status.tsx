import { useLingui } from "@lingui/react/macro";
import { SettingsGroup, SettingsRow } from "../../components/settings/SettingsRows";
import { useLocalModelStatus } from "./local-model-setup";

/** Shown only while a decision engine answers on the server's machine; there is nothing to set. */
export function DecisionEngineStatus() {
  const { t } = useLingui();
  const reachable = useLocalModelStatus().data?.decisionEngine?.reachable === true;
  if (!reachable) return null;
  return (
    <SettingsGroup className="mb-8" data-testid="decision-engine">
      <SettingsRow
        label={t`Decision engine`}
        control={
          <span className="text-body text-muted-foreground">{t`Laya, on this computer`}</span>
        }
      />
    </SettingsGroup>
  );
}
