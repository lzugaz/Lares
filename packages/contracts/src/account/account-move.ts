import * as z from "zod";
import { DataTableBotPermissionSchema, DataTableColumnSchema } from "../artifacts/tables.js";
import { Id, IsoDate } from "../ids.js";

/** The parts of an account export added for moving to a new computer. */

const json = z.json();
const jsonObject = z.record(z.string(), json);

/** A passphrase shorter than this is too easy to guess from a copied zip. */
export const ACCOUNT_EXPORT_MIN_PASSPHRASE = 12;
export const ACCOUNT_EXPORT_MAX_PASSPHRASE = 1024;
/** Carries the passphrase of an import, URI-encoded; never part of a URL. */
export const ACCOUNT_IMPORT_PASSPHRASE_HEADER = "x-lares-passphrase";
/** Set to import everything but the saved passwords and keys. */
export const ACCOUNT_IMPORT_SKIP_SECRETS_HEADER = "x-lares-skip-secrets";
export const ACCOUNT_IMPORT_PASSPHRASE_CODES = ["passphrase_required", "passphrase_wrong"] as const;

export const accountSpaceRecordSchemas = [
  z.object({
    type: z.literal("data_table"),
    id: Id,
    name: z.string(),
    description: z.string().nullable(),
    columns: z.array(DataTableColumnSchema),
    defaultBotAccess: DataTableBotPermissionSchema.nullable(),
    botAccess: z.array(z.object({ botId: Id, permission: DataTableBotPermissionSchema })),
    /** Absent from archives made before tables could be linked. */
    linkedBotIds: z.array(Id).default([]),
    createdByBotId: Id.nullable(),
    createdByExporter: z.boolean(),
    createdAt: IsoDate,
    updatedAt: IsoDate,
  }),
  z.object({
    type: z.literal("data_table_row"),
    id: Id,
    tableId: Id,
    values: jsonObject,
    createdAt: IsoDate,
    updatedAt: IsoDate,
  }),
  z.object({
    type: z.literal("collection"),
    id: Id,
    name: z.string(),
    icon: z.string().nullable(),
    iconColor: z.string().nullable(),
    kind: z.string().nullable(),
    fields: json,
    views: json,
    /** The exporter's own private collection. */
    private: z.boolean(),
    createdByBotId: Id.nullable(),
    createdByExporter: z.boolean(),
    pinnedAt: IsoDate.nullable(),
    archivedAt: IsoDate.nullable(),
    createdAt: IsoDate,
    updatedAt: IsoDate,
  }),
  z.object({
    type: z.literal("collection_record"),
    id: Id,
    collectionId: Id,
    values: jsonObject,
    startsAt: IsoDate.nullable(),
    endsAt: IsoDate.nullable(),
    allDay: z.boolean(),
    keys: z.array(z.object({ kind: z.string(), value: z.string() })),
    /** `toRecordId` may name a record later in the file. */
    relations: z.array(z.object({ fieldId: z.string(), toRecordId: Id })),
    createdByBotId: Id.nullable(),
    createdByExporter: z.boolean(),
    archivedAt: IsoDate.nullable(),
    createdAt: IsoDate,
    updatedAt: IsoDate,
  }),
  /** A picture a page shows; its bytes are stored like an artifact's. */
  z.object({
    type: z.literal("page_image"),
    id: Id,
    pageId: Id,
    mimeType: z.string(),
    width: z.number().int(),
    height: z.number().int(),
    createdAt: IsoDate,
  }),
  /** Only rules that ask or refuse: a move never brings back a standing "always allow". */
  z.object({
    type: z.literal("approval_rule"),
    effect: z.enum(["require_approval", "deny"]),
    matchKind: z.string(),
    matchValue: z.string(),
  }),
  z.object({
    type: z.literal("notification_preference"),
    finish: z.boolean(),
    help: z.boolean(),
    takeover: z.boolean(),
  }),
] as const;

/** Account-wide settings, and what the new computer has to set up itself. Holds no secret. */
export const AccountExportProfileSchema = z.object({
  settings: z.object({
    timezone: z.string().nullable(),
    location: z.string().nullable(),
    locale: z.string().nullable(),
    labs: z.array(z.string()),
    composerModelPicker: z.boolean().nullable(),
    streamReplies: z.boolean().nullable(),
    notificationSounds: z.boolean(),
    /** Absent from files exported before the setting existed. */
    botCalls: z.boolean().optional(),
    awayBrief: z.boolean().optional(),
    avatarStyle: z.string(),
    botAvatarSet: z.string(),
    privacyMode: z.boolean(),
  }),
  aboutMe: z.string(),
  approvalRules: z.array(
    z.object({
      effect: z.enum(["require_approval", "deny"]),
      matchKind: z.string(),
      matchValue: z.string(),
    }),
  ),
  /** Standing "always allow" rules left behind. */
  allowRulesLeftOut: z.number().int().nonnegative(),
  /** Which connection runs what. `connection` is the source id of a connection in the secrets. */
  modelRoles: z.array(
    z.object({
      role: z.string(),
      position: z.number().int(),
      provider: z.string(),
      modelId: z.string(),
      thinkingLevel: z.string().nullable(),
      connection: Id,
    }),
  ),
  modelPreferences: z.array(
    z.object({
      connection: Id,
      modelId: z.string().nullable(),
      thinkingLevel: z.string().nullable(),
    }),
  ),
  voicePreferences: z.array(
    z.object({
      connection: Id,
      voiceId: z.string(),
      speechModel: z.string().nullable(),
      isDefault: z.boolean(),
    }),
  ),
  connections: z.object({
    /** Model connections by source id; `signIn` ones never travel, even with passwords and keys. */
    models: z.array(z.object({ id: Id, name: z.string(), signIn: z.boolean() })),
    voices: z.array(z.object({ id: Id, name: z.string() })),
    vault: z.array(z.object({ id: Id, name: z.string() })),
    /** Integrations, MCP servers and memory providers, which are connected again. */
    apps: z.array(z.string()),
    messaging: z.array(z.string()),
  }),
  localModels: z.array(z.string()),
  knowledgeFolders: z.array(z.string()),
});
export type AccountExportProfile = z.infer<typeof AccountExportProfileSchema>;

/** What `secrets.json` holds once opened with the passphrase. */
export const AccountExportSecretsSchema = z.object({
  models: z.array(
    z.object({
      id: Id,
      provider: z.string(),
      label: z.string(),
      supportsImages: z.boolean(),
      value: z.string(),
    }),
  ),
  voices: z.array(z.object({ id: Id, provider: z.string(), value: z.string() })),
  vault: z.array(
    z.object({
      id: Id,
      /** The Space it belongs to, or null for the account's vault. */
      spaceId: Id.nullable(),
      name: z.string(),
      title: z.string(),
      note: z.string(),
      origin: z.string(),
      auth: json,
      policy: z.enum(["allow", "off", "ask"]),
      alsoOn: z.array(z.string()),
      value: z.string(),
      /** Spaces where only the chosen bots may use it. */
      limitedIn: z.array(Id),
      botIds: z.array(Id),
    }),
  ),
});
export type AccountExportSecrets = z.infer<typeof AccountExportSecretsSchema>;

export const AccountImportSummarySchema = z.object({
  bots: z.number().int().nonnegative(),
  chats: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  pages: z.number().int().nonnegative(),
  routines: z.number().int().nonnegative(),
  tables: z.number().int().nonnegative(),
  /** Passwords and keys restored. */
  secrets: z.number().int().nonnegative(),
});

export const AccountImportActionsSchema = z.object({
  signIn: z.array(z.string()),
  addKeys: z.array(z.string()),
  messaging: z.array(z.string()),
  localModels: z.array(z.string()),
  folders: z.array(z.string()),
  allowRulesLeftOut: z.number().int().nonnegative(),
});
export type AccountImportActions = z.infer<typeof AccountImportActionsSchema>;
