import type { ReactNode } from "react";

/**
 * The action row under a message. It always takes its height, so revealing it moves nothing.
 * Hover-capable pointers see it on hover or focus; touch always does.
 */
export function MessageHoverMetadata({
  align,
  pinned = false,
  children,
}: {
  align: "start" | "end";
  pinned?: boolean;
  children: ReactNode;
}) {
  const reveal = pinned
    ? "opacity-100"
    : "opacity-100 [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:group-hover/message:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:focus-within:pointer-events-auto [@media(hover:hover)_and_(pointer:fine)]:focus-within:opacity-100";

  return (
    <div
      data-testid="message-hover-rail"
      className={`mt-0.5 flex min-h-7 items-center transition-opacity ${reveal} ${
        align === "start" ? "-ms-1.5 justify-start" : "-me-1.5 justify-end"
      }`}
    >
      {children}
    </div>
  );
}
