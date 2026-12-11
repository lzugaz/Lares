export const TOOL_RESULT_UNAVAILABLE = "That tool result is unavailable in this attempt.";
export const TOOL_RESULT_BAD_OFFSET =
  "Invalid offset. Use nextOffset from the previous page or omit offset to start again.";
export const RECOVERABLE_TEXT_OMITTED = "[…]";

const RECOVERY_NOTICE_LEAD = '[Lares shortened this result. Read it with read_tool_result, id "';
const RECOVERY_NOTICE_END = '".]';
// compat-shim(after v0.23.0): notices stored in conversations saved before the rename.
const LEGACY_RECOVERY_NOTICE_LEAD =
  '[Rakazo shortened this result. Read it with read_tool_result, id "';
const RECOVERY_EXPIRED =
  "[Lares shortened this result. The omitted text was kept for the earlier attempt and is now unavailable.]";

export function toolResultRecoveryNotice(id: string): string {
  return RECOVERY_NOTICE_LEAD + id + RECOVERY_NOTICE_END;
}

export function expireToolResultNotice(text: string): string {
  const lead = [RECOVERY_NOTICE_LEAD, LEGACY_RECOVERY_NOTICE_LEAD].find((candidate) =>
    text.startsWith(candidate),
  );
  if (!lead) return text;
  const end = text.indexOf(RECOVERY_NOTICE_END, lead.length);
  return end < 0 ? text : RECOVERY_EXPIRED + text.slice(end + RECOVERY_NOTICE_END.length);
}
