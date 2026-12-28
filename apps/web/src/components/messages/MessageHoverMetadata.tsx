import type { ReactNode } from "react";

/**
 * The action row under a message. It always takes its height, so revealing it moves nothing.
 * Hover-capable pointers see it on hover or focus; touch always does.
 */
export function MessageHoverMetadata({
  align,
  pinned = false,
  label,
  children,
}: {
  align: "start" | "end";
  pinned?: boolean;
  /** Small text that stays visible beside the row, such as the model that wrote a reply. */
  label?: ReactNode;
  children: ReactNode;
}) {
  const reveal = pinned
    ? "opacity-100"
    : "opacity-100 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100";

  const rail = (
    <div
      data-testid="message-hover-rail"
      className={`mt-0.5 flex min-h-7 items-center transition-opacity ${reveal} ${
        align === "start" ? "-ms-1.5 justify-start" : "-me-1.5 justify-end"
      }`}
    >
      {children}
    </div>
  );
  if (!label) return rail;
  return (
    <div className={`flex items-center gap-2 ${align === "start" ? "" : "justify-end"}`}>
      <span
        data-testid="message-model"
        className="mt-0.5 ms-1 min-w-0 truncate text-caption text-muted-foreground [@media(hover:none)]:order-last"
      >
        {label}
      </span>
      {rail}
    </div>
  );
}
