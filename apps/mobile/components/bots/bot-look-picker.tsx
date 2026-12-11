import { BOT_PICKER_COLORS, LARES_AVATAR_STYLES } from "@lares/contracts";
import { botLookState, botLookWithColor, botLookWithStyle } from "@lares/core";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { useMobileTokens } from "../../lib/native/native";
import { BotAvatar } from "./bot-avatar";

/** The Lares character grid and color row for a bot's look, as on web. */
export function BotLookPicker({
  value,
  identity,
  disabled = false,
  onChange,
}: {
  value: string;
  identity?: string;
  /** While the look is being saved, so what is shown stays what is saved. */
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const { photo, style, color } = botLookState(value, identity);

  return (
    <View style={{ gap: 20 }}>
      <View>
        <Label>{t`Shape`}</Label>
        <View accessibilityRole="radiogroup" style={grid}>
          {LARES_AVATAR_STYLES.map((key, index) => {
            const next = botLookWithStyle(color, key);
            return (
              <Choice
                disabled={disabled}
                key={key}
                label={t`Shape ${ph({ number: index + 1 })}`}
                selected={!photo && style === key}
                onPress={() => onChange(next)}
              >
                <BotAvatar color={next} identity={identity} size={40} />
              </Choice>
            );
          })}
        </View>
      </View>
      <View>
        <Label>{t`Color`}</Label>
        <View accessibilityRole="radiogroup" style={grid}>
          {BOT_PICKER_COLORS.map((option, index) => {
            const selected = !photo && color.toLowerCase() === option.toLowerCase();
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={t`Color ${ph({ number: index + 1 })}`}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => onChange(botLookWithColor(value, option, identity))}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  padding: 3,
                  borderWidth: 2,
                  borderColor: selected ? tokens.foreground : "transparent",
                }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: 20,
                    backgroundColor: option,
                    borderWidth: 1,
                    borderColor: tokens.border,
                  }}
                />
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const grid = {
  flexDirection: "row",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: 10,
} as const;

function Label({ children }: { children: string }) {
  const tokens = useMobileTokens();
  return (
    <Text style={{ color: tokens.mutedForeground, fontSize: 14, marginBottom: 8 }}>{children}</Text>
  );
}

function Choice({
  disabled,
  label,
  selected,
  onPress,
  children,
}: {
  disabled: boolean;
  label: string;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        padding: 4,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: selected ? tokens.foreground : "transparent",
      }}
    >
      {children}
    </Pressable>
  );
}
