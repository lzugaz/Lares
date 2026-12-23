import { randomUUID } from "node:crypto";
import type { WriteStream } from "node:fs";
import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import type { AccountExportRecord } from "@lares/contracts";
import type { Prisma, PrismaClient } from "@lares/db";

type RecordOf<T extends AccountExportRecord["type"]> = Extract<AccountExportRecord, { type: T }>;

type WorkspaceRecord = RecordOf<
  | "data_table"
  | "data_table_row"
  | "collection"
  | "collection_record"
  | "approval_rule"
  | "notification_preference"
>;

/** What the importing Space knows that these records need. */
type WorkspaceTarget = {
  spaceId: string;
  userId: string;
  tempDir: string;
  /** Source id to new id, for every record imported so far. */
  ids: Map<string, string>;
  taken(id: string): boolean;
  missing(): Error;
  invalid(): Error;
};

const BATCH = 500;

/**
 * A Space's tables and collections. Rows and records name each other by id, so they wait on disk
 * until every id is known, as messages do.
 */
export class WorkspaceImport {
  tables = 0;
  private readonly pendingTables: Array<{ id: string; record: RecordOf<"data_table"> }> = [];
  private readonly pendingCollections: Array<{ id: string; record: RecordOf<"collection"> }> = [];
  private deferred: WriteStream | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly target: WorkspaceTarget,
    /** Ids inside a value, rewritten to the new ones. */
    private readonly remap: (value: unknown, ids: ReadonlyMap<string, string>) => unknown,
  ) {}

  private get path() {
    return path.join(this.target.tempDir, "workspace.jsonl");
  }

  private newId(sourceId: string): string {
    if (this.target.taken(sourceId)) throw this.target.invalid();
    const id = randomUUID();
    this.target.ids.set(sourceId, id);
    return id;
  }

  private mapped(sourceId: string): string {
    const id = this.target.ids.get(sourceId);
    if (!id) throw this.target.missing();
    return id;
  }

  private creator(record: { createdByBotId: string | null; createdByExporter: boolean }) {
    return {
      createdByBotId: record.createdByBotId
        ? (this.target.ids.get(record.createdByBotId) ?? null)
        : null,
      createdByUserId: record.createdByExporter ? this.target.userId : null,
    };
  }

  async record(record: WorkspaceRecord): Promise<void> {
    const { spaceId, userId } = this.target;
    switch (record.type) {
      case "data_table": {
        const id = this.newId(record.id);
        await this.prisma.dataTable.create({
          data: {
            id,
            spaceId,
            name: record.name,
            description: record.description,
            columns: record.columns as Prisma.InputJsonValue,
            defaultBotAccess: record.defaultBotAccess,
            ...this.creator(record),
            createdAt: new Date(record.createdAt),
            updatedAt: new Date(record.updatedAt),
          },
        });
        const access = record.botAccess.map((entry) => ({
          tableId: id,
          botId: this.mapped(entry.botId),
          permission: entry.permission,
        }));
        if (access.length) await this.prisma.dataTableBotAccess.createMany({ data: access });
        const links = record.linkedBotIds.map((botId) => ({
          tableId: id,
          botId: this.mapped(botId),
        }));
        if (links.length) await this.prisma.dataTableBotLink.createMany({ data: links });
        this.pendingTables.push({ id, record });
        this.tables++;
        return;
      }
      case "data_table_row":
        this.mapped(record.tableId);
        this.newId(record.id);
        return this.defer(record);
      case "collection": {
        const id = this.newId(record.id);
        await this.prisma.collection.create({
          data: {
            id,
            spaceId,
            name: record.name,
            icon: record.icon,
            iconColor: record.iconColor,
            kind: record.kind,
            fields: record.fields as Prisma.InputJsonValue,
            views: record.views as Prisma.InputJsonValue,
            memberUserId: record.private ? userId : null,
            ...this.creator(record),
            archivedAt: record.archivedAt ? new Date(record.archivedAt) : null,
            createdAt: new Date(record.createdAt),
            updatedAt: new Date(record.updatedAt),
          },
        });
        if (record.pinnedAt) {
          const last = await this.prisma.sidebarPin.findFirst({
            where: { spaceId, userId },
            orderBy: { position: "desc" },
            select: { position: true },
          });
          await this.prisma.sidebarPin.create({
            data: {
              spaceId,
              userId,
              collectionId: id,
              position: (last?.position ?? 0) + 1024,
              createdAt: new Date(record.pinnedAt),
            },
          });
        }
        this.pendingCollections.push({ id, record });
        return;
      }
      case "collection_record":
        this.mapped(record.collectionId);
        this.newId(record.id);
        return this.defer(record);
      case "approval_rule":
        await this.prisma.actionApprovalRule.createMany({
          data: [
            {
              spaceId,
              createdByUserId: userId,
              effect: record.effect,
              matchKind: record.matchKind,
              matchValue: record.matchValue,
            },
          ],
          skipDuplicates: true,
        });
        return;
      case "notification_preference": {
        const { type: _type, ...preference } = record;
        await this.prisma.notificationPreference.deleteMany({ where: { spaceId, userId } });
        await this.prisma.notificationPreference.create({
          data: { spaceId, userId, ...preference },
        });
        return;
      }
    }
  }

  private async defer(record: RecordOf<"data_table_row" | "collection_record">) {
    this.deferred ??= createWriteStream(this.path);
    const stream = this.deferred;
    if (stream.write(`${JSON.stringify(record)}\n`)) return;
    await new Promise<void>((resolve, reject) => {
      stream.once("drain", resolve);
      stream.once("error", reject);
    });
  }

  /** Writes what waited, once every record of the Space has its new id. */
  async finish(): Promise<void> {
    const { spaceId } = this.target;
    const { ids } = this.target;
    // A link column or relation field may point at a table or collection that came later.
    for (const { id, record } of this.pendingTables)
      await this.prisma.dataTable.update({
        where: { id },
        data: {
          columns: this.remap(record.columns, ids) as Prisma.InputJsonValue,
          updatedAt: new Date(record.updatedAt),
        },
      });
    for (const { id, record } of this.pendingCollections)
      await this.prisma.collection.update({
        where: { id },
        data: {
          fields: this.remap(record.fields, ids) as Prisma.InputJsonValue,
          views: this.remap(record.views, ids) as Prisma.InputJsonValue,
          updatedAt: new Date(record.updatedAt),
        },
      });
    const stream = this.deferred;
    if (!stream) return;
    this.deferred = null;
    await new Promise<void>((resolve, reject) => {
      stream.once("error", reject);
      stream.end(resolve);
    });
    const rows: Prisma.DataTableRowCreateManyInput[] = [];
    const records: Prisma.CollectionRecordCreateManyInput[] = [];
    const keys: Prisma.CollectionRecordKeyCreateManyInput[] = [];
    const relations: Prisma.CollectionRecordRelationCreateManyInput[] = [];
    const flush = async () => {
      if (rows.length) await this.prisma.dataTableRow.createMany({ data: rows.splice(0) });
      if (records.length)
        await this.prisma.collectionRecord.createMany({ data: records.splice(0) });
      if (keys.length) await this.prisma.collectionRecordKey.createMany({ data: keys.splice(0) });
    };
    const lines = createInterface({
      input: createReadStream(this.path),
      crlfDelay: Number.POSITIVE_INFINITY,
    });
    for await (const line of lines) {
      const record = JSON.parse(line) as RecordOf<"data_table_row" | "collection_record">;
      const id = this.mapped(record.id);
      const dates = {
        createdAt: new Date(record.createdAt),
        updatedAt: new Date(record.updatedAt),
      };
      const values = this.remap(record.values, ids) as Prisma.InputJsonValue;
      if (record.type === "data_table_row") {
        rows.push({ id, spaceId, tableId: this.mapped(record.tableId), values, ...dates });
      } else {
        const collectionId = this.mapped(record.collectionId);
        records.push({
          id,
          spaceId,
          collectionId,
          values,
          startsAt: record.startsAt ? new Date(record.startsAt) : null,
          endsAt: record.endsAt ? new Date(record.endsAt) : null,
          allDay: record.allDay,
          ...this.creator(record),
          archivedAt: record.archivedAt ? new Date(record.archivedAt) : null,
          ...dates,
        });
        keys.push(...record.keys.map((key) => ({ ...key, spaceId, collectionId, recordId: id })));
        for (const { fieldId, toRecordId } of record.relations) {
          const to = ids.get(toRecordId);
          if (to) relations.push({ spaceId, fromRecordId: id, fieldId, toRecordId: to });
        }
      }
      if (rows.length >= BATCH || records.length >= BATCH) await flush();
    }
    await flush();
    // Last, so both ends of every link exist.
    for (let start = 0; start < relations.length; start += BATCH)
      await this.prisma.collectionRecordRelation.createMany({
        data: relations.slice(start, start + BATCH),
        skipDuplicates: true,
      });
    await rm(this.path, { force: true });
  }

  destroy() {
    this.deferred?.destroy();
  }
}
