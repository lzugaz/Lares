import { ChatMarkdown } from "@lares/chat-ui/web";
import type { DataTable, DataTableRow } from "@lares/contracts";
import { buildTable } from "@lares/core";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot } from "react-dom/client";
import { TableGrid } from "../../src/components/tables/table-grid";
import { TableBlockView } from "../../src/pages/shell/chat/table-block";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
const name = params.get("case") ?? "short";
document.documentElement.dataset.theme = params.get("theme") ?? "light";

const sentence = (i: number) =>
  `Row ${i}: the supplier confirmed the delivery window and asked us to check the invoice before Friday so the order can ship.`;
const longCell = `${"This note has a lot of detail about what happened on the call. ".repeat(31)}THE END`;
const link = "https://example.test/reports/2026/quarterly/very-long-path-without-any-breaks-at-all";

const cases: Record<string, Parameters<typeof buildTable>[0]> = {
  short: {
    data: [
      ["Item", "Qty", "State"],
      ["Apples", 3, "Ready"],
      ["Pears", 5, "Waiting"],
    ],
  },
  wide: {
    title: "Supplier follow-ups",
    data: [
      ["Supplier", "Status", "What happened", "Next step", "Owner", "Due", "Risk", "Notes"],
      ...[1, 2, 3].map((i) => [
        `Supplier ${i}`,
        "Waiting",
        sentence(i),
        sentence(i + 1),
        "Sam",
        "2026-05-01",
        sentence(i + 2),
        sentence(i + 3),
      ]),
    ],
  },
  huge: {
    data: [
      ["Name", "Notes"],
      ["Alpha", longCell],
      ["Beta", "Short."],
    ],
  },
  links: {
    data: [
      ["Page", "Address", "Unbroken"],
      ["Report", link, "x".repeat(90)],
      ["Docs", `[Read the documentation](${link})`, "ok"],
    ],
  },
  totals: {
    data: [
      ["Month", "Revenue", "Orders"],
      ["January", 1234567.5, 120],
      ["February", 98000, 88],
    ],
    totals: ["Revenue", "Orders"],
  },
  groups: {
    data: [
      ["Team", "Task", "Detail"],
      ["Design", "Icons", sentence(1)],
      ["Build", "Release", sentence(2)],
      ["Design", "Copy", "Done"],
    ],
    group_by: "Team",
  },
  many: {
    data: [
      ["#", "Name", "Comment"],
      ...Array.from({ length: 250 }, (_, i) => [i + 1, `Item ${i + 1}`, sentence(i + 1)]),
    ],
  },
  rtl: {
    title: "הזמנות",
    data: [
      ["ספק", "כמות", "הערה"],
      [
        "צפון",
        4,
        "הספק אישר את מועד המשלוח וביקש שנבדוק את החשבונית לפני יום שישי כדי שההזמנה תישלח בזמן.",
      ],
      ["דרום", 12, "הכול תקין."],
    ],
  },
};

const markdown = [
  "| Supplier | What happened | Address |",
  "| --- | --- | --- |",
  `| Supplier 1 | ${sentence(1)} | ${link} |`,
  `| Supplier 2 | ${longCell} | short |`,
].join("\n");

const grid: DataTable = {
  id: "t",
  name: "Follow-ups",
  permission: params.has("readonly") ? "read" : "write",
  columns: [
    { id: "a", name: "Supplier", type: "text" },
    { id: "b", name: "What happened since the last call with the supplier", type: "long_text" },
    { id: "c", name: "Tags", type: "multi_select", options: ["Urgent", "Invoice", "Delivery"] },
    { id: "d", name: "Address", type: "text" },
    { id: "e", name: "Count", type: "number" },
  ],
} as unknown as DataTable;
const gridRows = [
  {
    id: "1",
    values: {
      a: "Supplier one with a rather long trading name",
      b: `${sentence(1)}\nSecond line.\n${longCell}`,
      c: ["Urgent", "Invoice", "Delivery"],
      d: link,
      e: 4,
    },
  },
  { id: "2", values: { a: "Two", b: "Short.", c: ["Urgent"], d: "ok", e: 12000 } },
] as unknown as DataTableRow[];

const noop = () => {};
const view =
  name === "markdown" ? (
    <div className="max-w-[720px]">
      <ChatMarkdown streaming={false}>{markdown}</ChatMarkdown>
    </div>
  ) : name === "grid" ? (
    <TableGrid
      table={grid}
      rows={gridRows}
      sort={null}
      onSort={noop}
      onEditColumn={noop}
      onRemoveColumn={noop}
      onAddColumn={noop}
      onAddRow={noop}
      onChange={noop}
      onRemoveRow={noop}
    />
  ) : params.has("panel") ? (
    <div className="ms-auto flex h-[640px] w-full max-w-[560px] flex-col border-s border-border">
      <TableBlockView block={buildTable(cases[name]!)} fill />
    </div>
  ) : (
    <TableBlockView block={buildTable(cases[name]!)} />
  );

const i18n = setupI18n({ locale: "en", messages: { en: {} } });
createRoot(document.getElementById("root")!).render(
  <I18nProvider i18n={i18n}>
    <main className="min-h-screen bg-background px-4 py-5 text-foreground">{view}</main>
  </I18nProvider>,
);
