import type { KeyboardEvent } from "react";
import { isComposingKey } from "../shell/shell-shortcuts";

/** Enter finishes a text field that saves when it loses focus. */
export function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter" || isComposingKey(event.nativeEvent)) return;
  event.preventDefault();
  event.currentTarget.blur();
}
