# Tables

> [!NOTE]
> Tables are a Labs feature. Each account turns them on in **Settings → Labs**. There is no
> server setting for them.

A table is a small database that you and your bots fill in, like a simple spreadsheet. Choose
**Tables** in the navigation rail on web and desktop (or from the account menu on a narrow
screen).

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

50 columns per table, 10,000 rows per table, 10 linked tables per bot, 100 KB per row, 500 rows per query, 100 rows per bot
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

## Linked tables

A linked table is where a bot records that kind of thing by default, in every chat and routine.
When you ask it to track or log something, it adds rows there instead of making a new table or a
file, and asks if more than one table could be meant. It makes a CSV file only when you ask for a
file or an export. Rows you add or change by hand are the same rows the bot reads.

Link or unlink a table in one of three ways:

- On the table, select **Link a bot** (it then shows the linked bots' names) and check the bots.
- In a bot's **Settings**, under **Linked tables**, add a table with **+** or remove one.
- Tell the bot, for example "put my expenses in the Expenses table".

A link gives no access. A bot can be linked only to a table it can already edit, and the link is
removed if it can no longer edit it. A bot can link only itself, and only in your own chats and
routines, not when a webhook, another bot or someone else in a messaging channel started the run.
A bot can have up to 10 linked tables. In messaging chats with other people, the bot is not told
which tables are linked to it.

## Bot tools

Bots can list tables and read a schema (`tables`), query rows with filters and sorting
(`table_query`), insert, update and delete rows, create a table, add or change columns, link a
table to themselves (`table_link`), and share a table (`table_share`). They may use a column's
name or its id. A bot can't create a table with the same name as one it can already see.

Deleting rows (`table_delete_rows`), changing or removing a column (`table_change_column`) and
sharing (`table_share`) go through the [approvals](./approvals.md) flow. Reading and inserting
or updating rows do not ask.

## Privacy and storage

Tables live in your server's database. Cell values are encrypted like other user content, see
[content encryption](./content-encryption.md); table and column names are not. Because values are
encrypted, filtering, sorting and search run on the server after decrypting, which is why a
table holds at most 10,000 rows. Privacy mode is unchanged.

## Not covered yet

- [Pages](./pages.md) can't show a table's live data yet.
- Account exports include tables, rows and bot access, but not who changed what.
- Deleting a row leaves links to it in other tables empty rather than removing them.
