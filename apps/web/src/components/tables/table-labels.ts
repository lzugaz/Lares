import type { DataTableColumnType } from "@lares/contracts";
import { useLingui } from "@lingui/react/macro";

/** The names of the column types, in the order they are offered. */
export function useColumnTypeOptions(): { value: DataTableColumnType; label: string }[] {
  const { t } = useLingui();
  return [
    { value: "text", label: t`Text` },
    { value: "long_text", label: t`Long text` },
    { value: "number", label: t`Number` },
    { value: "checkbox", label: t`Checkbox` },
    { value: "date", label: t`Date` },
    { value: "select", label: t`Select` },
    { value: "multi_select", label: t`Multi-select` },
    { value: "url", label: t`URL` },
    { value: "email", label: t`Email` },
    { value: "link", label: t`Link to a row` },
  ];
}
