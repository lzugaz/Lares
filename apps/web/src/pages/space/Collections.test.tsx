// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TagsEditor } from "./Collections";

it("keeps a comma and a space while tags are typed", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <TagsEditor
        id="tags"
        field={{ id: "tags", name: "Tags", type: "multi_select" }}
        value={["new lead"]}
        onChange={onChange}
      />,
    ),
  );
  const input = host.querySelector("input") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "new lead, ",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(input.value).toBe("new lead, ");
  expect(onChange).toHaveBeenLastCalledWith(["new lead"]);
  await act(async () => root.unmount());
  host.remove();
});
