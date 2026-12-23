import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { rpcQuery } from "../../lib/query/query";
import { useScreenQuery } from "../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../settings/settings-group";

const SOURCE_ORDER = { user: 0, plugin: 1, builtin: 2 } as const;

/** What a bot can use: what it was taught, then the person's, plugins' and built-in skills. */
export function BotSkills({ botId }: { botId: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const skills = useScreenQuery(rpcQuery("agentSkills/list"));
  const taught = useScreenQuery(rpcQuery("skills/list", { botId }));
  const [all, setAll] = useState(false);
  const rows = [
    ...(taught.data ?? [])
      .filter((skill) => skill.status === "saved")
      .map((skill) => ({
        id: skill.id,
        title: skill.name || skill.goal,
        // Teaching lives on web and desktop, so a phone only reads what was taught.
        open: () =>
          Alert.alert(
            skill.name || skill.goal,
            [skill.playbook.whenToUse, ...skill.playbook.steps].filter(Boolean).join("\n"),
          ),
      })),
    ...(skills.data ?? [])
      .toSorted((a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source])
      .map((skill) => ({
        id: skill.id,
        title: skill.name,
        open: () => router.push({ pathname: "/skill", params: { id: skill.id } }),
      })),
  ];
  if (!rows.length) return null;
  return (
    <View>
      <SettingsGroup label={t`Skills`}>
        {(all ? rows : rows.slice(0, 5)).map((row) => (
          <SettingsRow
            key={row.id}
            accessibilityRole="button"
            title={row.title}
            chevron="right"
            onPress={row.open}
          />
        ))}
        {!all && rows.length > 5 ? (
          <SettingsRow
            key="show-more"
            accessibilityRole="button"
            title={t`Show more`}
            dimmed
            onPress={() => setAll(true)}
          />
        ) : null}
      </SettingsGroup>
    </View>
  );
}
