import { createContext, useContext } from "react";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const ThreadDockHeightContext = createContext<SharedValue<number> | null>(null);

export function useContentBottomInset(): number {
  const insets = useSafeAreaInsets();
  return insets.bottom;
}
