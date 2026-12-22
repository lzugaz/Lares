# Tables

> [!NOTE]
> Tables are a Labs feature. Each account turns them on in **Settings → Labs**. There is no
> server setting for them.

A table is a small database that you and your bots fill in, like a simple spreadsheet. Choose
**Tables** in the navigation rail on web and desktop (or from the account menu on a narrow
screen). The iOS and Android apps show tables and their rows but don't edit them.

Select **New table**, name it, and optionally pick a CSV file to import. Types are guessed from
the data. In the grid you can edit a cell by typing in it, add and delete rows and columns, rename
a column, change its type, sort, filter, search and **Export CSV**. A bot's changes appear without
a refresh.

## Columns

Text, long text, number, checkbox, date, single select, multi select, URL, email, and a link to a
row in another table. Changing a column's type converts each cell where it can, and empties the
cells that don't fit (you are told how many). Select options come from the column; for a CSV
import they are the values found in it.

## Limits

One place defines them (`DATA_TABLE_LIMITS` in `packages/contracts/src/artifacts/tables.ts`):
50 columns per table, 10,000 rows per table, 100 KB per row, 500 rows per query, 100 rows per bot
batch, 10 MB per CSV import. A write over a limit is refused with a plain message.

## Who can use a table

Tables belong to a space, like board tickets and pages. Everyone in the space can use all of its
tables from the app. Bots are different: **each table has an access list of bots**, and the
backend enforces it. A bot without access can't list, read or write the table; to that bot it
doesn't exist.

- A table you create is shared with **all your bots, read and write** (including bots you add
  later).
- A table a bot creates is shared with **that bot only**.
- Change this in the table's **Share with bots** settings: an **All bots** row and one row per bot,
  each with **View** and **Edit** checkboxes. A bot's own row overrides **All bots**.
- A bot with write access can share the table with another bot, but only after you approve it.
  This approval always asks and has no "Always allow".
- In a group chat each bot acts on its own: it can use a table if it has access itself. There is
  no separate group entry.
- Only people can delete a table or change who can use it. Bots can't delete tables.

## Bot tools

Bots can list tables and read a schema (`tables`), query rows with filters and sorting
(`table_query`), insert, update and delete rows, create a table, add or change columns, and share
a table (`table_share`). They may use a column's name or its id.

Deleting rows (`table_delete_rows`), changing or removing a column (`table_change_column`) and
sharing (`table_share`) go through the [approvals](./approvals.md) flow. Reading and inserting
or updating rows do not ask.

## Privacy and storage

Tables live in your server's database. Cell values are encrypted like other user content, see
[content encryption](./content-encryption.md); table and column names are not. Because values are
encrypted, filtering, sorting and search run on the server after decrypting, which is why a
table holds at most 10,000 rows. Privacy mode is unchanged.

## Not covered yet

- **Pages.** A page's live data reads connected-app tools as the viewer
  (`apps/api/src/content/page-source.ts`), and a built-in tool doesn't fit that path. Showing a
  table or a filtered view on a page needs its own source kind.
- Activity on a table (who changed what) isn't part of an account export; the tables, rows and bot
  access are.
- Deleting a row leaves links to it in other tables empty rather than removing them.
- On mobile tables are view-only.
- Tables overlap with the CRM lab (`collections`): a later change could merge them.
