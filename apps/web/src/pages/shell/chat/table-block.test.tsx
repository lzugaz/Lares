// @vitest-environment jsdom

import { buildTable } from "@lares/core";
import { i18n } from "@lingui/core";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TableBlockView } from "./table-block";

const people = ["Zed", "Amy", "Bob", "Cy", "Di", "Eve", "Flo", "Gus", "Hal", "Ida", "Jo", "Kay"];
const data = people.map((Name, i) => ({ Name, Revenue: `$${(i + 1) * 100 * (i % 2 ? 1 : 3)}` }));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const names = () =>
  [...container.querySelectorAll("tbody tr")].map((row) => row.firstElementChild?.textContent);
const press = (label: string) =>
  act(() => {
    [...container.querySelectorAll("th button")]
      .find((button) => button.textContent === label)
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

it("sorts a column by value, filters rows, and copies what is shown as tab-separated text", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  act(() => root.render(<TableBlockView block={buildTable({ data, totals: ["Revenue"] })} />));
  expect(names()[0]).toBe("Zed");

  press("Revenue");
  expect(names().slice(0, 3)).toEqual(["Amy", "Zed", "Cy"]);
  press("Revenue");
  expect(names()[0]).toBe("Jo");
  press("Revenue");
  expect(names()[0]).toBe("Zed");

  const filter = container.querySelector<HTMLInputElement>('input[type="search"]');
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(filter, "300");
    filter?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(names()).toEqual(["Zed", "Jo"]);
  expect(container.querySelector("tfoot")?.textContent).toBe("Total$3,600");

  await act(async () => {
    container.querySelector<HTMLButtonElement>('[aria-label="Copy table"]')?.click();
  });
  expect(writeText).toHaveBeenCalledWith("Name\tRevenue\nZed\t300\nJo\t3300");
});

it("shows the start of a long cell until Show more, and says when text was cut", () => {
  const long = `${"word ".repeat(500)}END`;
  act(() => root.render(<TableBlockView block={buildTable({ data: [["Note"], [long]] })} />));
  const cell = () => container.querySelector("tbody td");
  expect(cell()?.textContent).not.toContain("END");
  expect(container.textContent).toContain("Some cell text was cut");

  const short = buildTable({ data: [["Note"], [`${"word ".repeat(100)}END`]] });
  act(() => root.render(<TableBlockView block={short} />));
  expect(container.textContent).not.toContain("Some cell text was cut");
  act(() => cell()?.querySelector("button")?.click());
  expect(cell()?.textContent).toContain("ENDShow less");
});
