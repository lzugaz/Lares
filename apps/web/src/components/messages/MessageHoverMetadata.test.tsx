import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageHoverMetadata } from "./MessageHoverMetadata";

function render(align: "start" | "end", pinned = false) {
  return renderToStaticMarkup(
    <MessageHoverMetadata align={align} pinned={pinned}>
      <div data-testid="message-actions" />
    </MessageHoverMetadata>,
  );
}

describe("MessageHoverMetadata", () => {
  it("keeps its row in flow and reveals it on hover or focus", () => {
    const html = render("start");

    expect(html).toContain('data-testid="message-hover-rail"');
    expect(html).toContain("min-h-7");
    expect(html).not.toContain("absolute");
    expect(html).toContain("opacity-0");
    expect(html).toContain("@media(hover:hover)_and_(pointer:fine)");
    expect(html).toContain("group-hover/message:opacity-100");
    expect(html).toContain("focus-within:opacity-100");
  });

  it("lines the actions up with the edge of the message", () => {
    expect(render("start")).toContain("justify-start");
    expect(render("end")).toContain("justify-end");
  });

  it("pins the row open while a nested menu is active", () => {
    const html = render("start", true);

    expect(html).toContain("opacity-100");
    expect(html).not.toContain("group-hover/message:opacity-100");
  });
});
