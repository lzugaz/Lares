export type ValueFormatKind = "number" | "currency" | "percent" | "compact";

export type ValueFormat = { valueFormat: ValueFormatKind; currency?: string };

const FORMATTERS = new Map<string, Intl.NumberFormat>();

function formatter(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let found = FORMATTERS.get(key);
  if (!found) {
    found = new Intl.NumberFormat("en-US", options);
    FORMATTERS.set(key, found);
  }
  return found;
}

function validCurrency(code: string | undefined): string {
  const upper = (code ?? "USD").toUpperCase();
  try {
    new Intl.NumberFormat("en-US", { style: "currency", currency: upper });
    return upper;
  } catch {
    return "USD";
  }
}

/** Format a value for an axis tick or a label. `compact` shortens big numbers (1.2K, 3.4M). */
export function formatValue(value: number, format: ValueFormat, compact = false): string {
  if (!Number.isFinite(value)) return "";
  switch (format.valueFormat) {
    case "percent":
      return formatter("percent", { style: "percent", maximumFractionDigits: 1 }).format(value);
    case "currency": {
      const currency = validCurrency(format.currency);
      return compact
        ? formatter(`currency-compact-${currency}`, {
            style: "currency",
            currency,
            notation: "compact",
            maximumFractionDigits: 1,
          }).format(value)
        : formatter(`currency-${currency}`, {
            style: "currency",
            currency,
            maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
          }).format(value);
    }
    case "compact":
      return formatter("compact", { notation: "compact", maximumFractionDigits: 1 }).format(value);
    default:
      return compact
        ? formatter("number-compact", { notation: "compact", maximumFractionDigits: 1 }).format(
            value,
          )
        : formatter("number", { maximumFractionDigits: 2 }).format(value);
  }
}

/** An axis tickFormat that carries a declarative format instead of code. */
export function isValueFormat(value: unknown): value is ValueFormat {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { valueFormat?: unknown }).valueFormat === "string"
  );
}

export function tickFormatter(format: ValueFormat): (value: unknown) => string {
  return (value) => formatValue(Number(value), format, true);
}
