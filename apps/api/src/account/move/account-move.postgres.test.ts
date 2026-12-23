import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AdapterContext, JobPublisher, SandboxProvider } from "@lares/adapter-kit";
import {
  EncryptedSecretStore,
  LocalAgentHomeStore,
  openVaultValue,
  storeBotSecret,
} from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import type { PrismaClient } from "@lares/db";
import {
  createDb,
  createTable,
  insertTableRows,
  LocalKeyProvider,
  masterKeysFromEnv,
  runAsSystem,
  setSpaceSettingOverride,
} from "@lares/db";
import { unzipSync } from "fflate";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mountAccountExportRoute } from "../account-export.js";
import type { AccountImportOptions } from "../account-import.js";
import { importAccount } from "../account-import.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

const PASSPHRASE = "correct horse battery";
const MODEL_KEY = "sk-fake-move-model-key";
const VOICE_KEY = "fake-move-voice-key";
const VAULT_VALUE = "fake-move-vault-value";
const SPACE_VALUE = "fake-move-space-value";

describePostgres("moving an account to a new computer (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const source = `move-source-${suffix}`;
  const target = `move-target-${suffix}`;
  const sourceOrg = `move-source-org-${suffix}`;
  const targetOrg = `move-target-org-${suffix}`;
  const sourceSpace = `move-source-space-${suffix}`;
  const targetSpace = `move-target-space-${suffix}`;
  const bot = `move-bot-${suffix}`;
  const secretStore = new EncryptedSecretStore("account-move-test");
  const blobs = new Map<string, Uint8Array>([["move-image", new Uint8Array([1, 2, 3])]]);
  const context: AdapterContext = {
    operationId: "test",
    traceId: "test",
    spaceId: sourceSpace,
    userId: source,
    signal: new AbortController().signal,
  };
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let root: string;

  beforeAll(() =>
    runAsSystem("test fixture", async () => {
      root = await mkdtemp(path.join(tmpdir(), "lares-account-move-"));
      const keyProvider = new LocalKeyProvider([
        { id: "move-test", key: randomBytes(32) },
        ...masterKeysFromEnv(),
      ]);
      db = createDb(databaseUrl!, { keyProvider, encryptContent: true });
      prisma = db.prisma;
      const now = new Date();
      for (const [userId, org, space] of [
        [source, sourceOrg, sourceSpace],
        [target, targetOrg, targetSpace],
      ] as const) {
        await prisma.user.create({
          data: { id: userId, name: userId, email: `${userId}@lares.test`, emailVerified: false },
        });
        await prisma.organization.create({
          data: { id: org, name: org, slug: org, createdAt: now },
        });
        await prisma.space.create({
          data: { id: space, organizationId: org, name: "Home", isDefault: true },
        });
        await prisma.member.create({
          data: {
            id: `${org}-${userId}`,
            organizationId: org,
            userId,
            role: "owner",
            createdAt: now,
          },
        });
        await prisma.spaceMember.updateMany({
          where: { spaceId: space, userId },
          data: { role: "owner" },
        });
      }
      await prisma.user.update({
        where: { id: source },
        data: { timezone: "Pacific/Auckland", labs: ["tables"] },
      });
      await prisma.userProfile.create({ data: { userId: source, content: "Likes PERSIMMON" } });
      await prisma.userActionApprovalRule.createMany({
        data: [
          { userId: source, effect: "require_approval", matchKind: "tool", matchValue: "send" },
          { userId: source, effect: "always_allow", matchKind: "tool", matchValue: "pay" },
        ],
      });
      await prisma.connection.create({
        data: {
          userId: source,
          spaceId: sourceSpace,
          connectorId: "gmail",
          provider: "fake",
          displayName: "Gmail",
          status: "active",
        },
      });

      const model = await secretStore.put(MODEL_KEY, context);
      await prisma.secret.create({
        data: { id: model.id, userId: source, kind: "model", ciphertext: model.ciphertext },
      });
      const credential = await prisma.userModelCredential.create({
        data: { userId: source, provider: "anthropic", label: "Work", secretId: model.id },
      });
      await prisma.userModelRoleChoice.create({
        data: {
          userId: source,
          role: "main",
          position: 0,
          provider: "anthropic",
          modelId: "claude-haiku-5-5",
          credentialId: credential.id,
        },
      });
      const voice = await secretStore.put(VOICE_KEY, context);
      await prisma.secret.create({
        data: { id: voice.id, userId: source, kind: "voice", ciphertext: voice.ciphertext },
      });
      await prisma.userVoiceCredential.create({
        data: { userId: source, provider: "elevenlabs", secretId: voice.id },
      });

      await prisma.bot.create({
        data: { id: bot, spaceId: sourceSpace, userId: source, name: "Scout", color: "blue" },
      });
      await storeBotSecret({
        prisma,
        secretStore,
        scope: { userId: source, spaceId: sourceSpace, vault: "account" },
        destination: { name: "example", origin: "https://example.com", auth: { type: "bearer" } },
        plaintext: VAULT_VALUE,
        policy: "off",
        bots: { botIds: [bot] },
      });
      await setSpaceSettingOverride(
        prisma,
        { userId: source, spaceId: sourceSpace },
        "credentials",
        true,
      );
      await storeBotSecret({
        prisma,
        secretStore,
        scope: { userId: source, spaceId: sourceSpace, vault: "space" },
        destination: { name: "space-key", origin: "https://example.org", auth: { type: "bearer" } },
        plaintext: SPACE_VALUE,
      });

      const actor = { spaceId: sourceSpace, userId: source };
      const people = await createTable(prisma, actor, {
        name: "People",
        columns: [{ name: "Name", type: "text" }],
      });
      const [ada] = await insertTableRows(prisma, actor, {
        tableId: people.id,
        rows: [{ Name: "Ada QUINCE" }],
      });
      const deals = await createTable(prisma, actor, {
        name: "Deals",
        columns: [{ name: "Owner", type: "link", linkTableId: people.id }],
      });
      await insertTableRows(prisma, actor, { tableId: deals.id, rows: [{ Owner: ada!.id }] });
      await prisma.dataTable.update({ where: { id: people.id }, data: { defaultBotAccess: null } });
      await prisma.dataTableBotAccess.create({
        data: { tableId: people.id, botId: bot, permission: "read" },
      });

      await prisma.dataTableBotLink.create({ data: { tableId: deals.id, botId: bot } });

      const collection = await prisma.collection.create({
        data: { spaceId: sourceSpace, name: "CRM", fields: [], views: [], createdByUserId: source },
      });
      const [first, second] = await Promise.all(
        ["first", "second"].map((title) =>
          prisma.collectionRecord.create({
            data: { spaceId: sourceSpace, collectionId: collection.id, values: { title } },
          }),
        ),
      );
      await prisma.collectionRecordRelation.create({
        data: {
          spaceId: sourceSpace,
          fromRecordId: first!.id,
          fieldId: "next",
          toRecordId: second!.id,
        },
      });

      const page = await prisma.page.create({
        data: { spaceId: sourceSpace, userId: source, title: "Plan", currentVersion: 1 },
      });
      const image = await prisma.pageImage.create({
        data: {
          pageId: page.id,
          spaceId: sourceSpace,
          hash: "x",
          mimeType: "image/png",
          width: 1,
          height: 1,
          size: 3,
          storageKey: "move-image",
        },
      });
      await prisma.pageVersion.create({
        data: {
          pageId: page.id,
          version: 1,
          title: "Plan",
          source: "![chart](image:chart)",
          code: "",
          abilities: [],
          images: { chart: image.id },
        },
      });
    }),
  );

  afterAll(async () => {
    await runAsSystem("test fixture", async () => {
      await prisma.organization.deleteMany({ where: { id: { in: [sourceOrg, targetOrg] } } });
      await prisma.user.deleteMany({ where: { id: { in: [source, target] } } });
    });
    await rm(root, { recursive: true, force: true });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function download(passphrase: string | null) {
    const app = new Hono();
    mountAccountExportRoute(app, {
      prisma,
      secrets: secretStore,
      auth: {
        readAccountExportToken: async () => source,
        spendAccountExportToken: async () => source,
      },
      artifacts: { get: async (key) => blobs.get(key)! },
      home: { exportHome: async function* () {} },
    });
    const response = passphrase
      ? await app.request("/api/account/export", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: "t", passphrase }).toString(),
        })
      : await app.request("/api/account/export?token=t");
    expect(response.status).toBe(200);
    return new Uint8Array(await response.arrayBuffer());
  }

  const actor: Actor = {
    userId: target,
    spaceId: targetSpace,
    email: `${target}@lares.test`,
    isDeploymentOwner: false,
  };
  const noop = new Proxy({}, { get: () => async () => undefined });
  const load = (bytes: Uint8Array, options: AccountImportOptions) =>
    importAccount(
      {
        prisma,
        secrets: secretStore,
        allowPrivateEndpoint: false,
        artifacts: {
          put: async ({ bytes: data }: { bytes: Uint8Array }) => {
            const id = `moved-${blobs.size}-${suffix}`;
            blobs.set(id, data);
            return { id, hash: "" };
          },
          remove: async (id: string) => void blobs.delete(id),
        } as never,
        home: new LocalAgentHomeStore(root),
        sandbox: noop as SandboxProvider,
        jobs: noop as JobPublisher,
        memoryProviders: { resolve: async () => null },
        dataDir: root,
        maxArtifactBytes: 1024 * 1024,
      },
      actor,
      (async function* () {
        yield bytes;
      })(),
      options,
    );
  const targetSpaces = () =>
    runAsSystem("test check", () => prisma.spaceMember.count({ where: { userId: target } }));

  it("keeps passwords and keys out unless asked, and never writes them in the clear", async () => {
    const plain = unzipSync(await download(null));
    expect(plain["secrets.json"]).toBeUndefined();
    const sealed = unzipSync(await download(PASSPHRASE));
    expect(sealed["secrets.json"]).toBeDefined();
    for (const files of [plain, sealed]) {
      const text = Object.values(files)
        .map((bytes) => new TextDecoder().decode(bytes))
        .join("\n");
      for (const value of [MODEL_KEY, VOICE_KEY, VAULT_VALUE, SPACE_VALUE])
        expect(text).not.toContain(value);
    }
  });

  it("asks for the passphrase before writing anything", async () => {
    const archive = await download(PASSPHRASE);
    const before = await targetSpaces();
    await expect(load(archive, {})).rejects.toMatchObject({ code: "passphrase_required" });
    await expect(load(archive, { passphrase: "not the passphrase" })).rejects.toMatchObject({
      code: "passphrase_wrong",
    });
    expect(await targetSpaces()).toBe(before);
  });

  it("brings tables, pages, settings and keys to a fresh account", async () => {
    const result = await load(await download(PASSPHRASE), { passphrase: PASSPHRASE });
    expect(result.summary).toMatchObject({ bots: 1, tables: 2, pages: 1, secrets: 4 });
    expect(result.actions).toMatchObject({
      signIn: ["Gmail"],
      addKeys: [],
      allowRulesLeftOut: 1,
    });
    const space = result.spaces[0]!.id;
    await runAsSystem("test check", async () => {
      const moved = await prisma.bot.findFirstOrThrow({ where: { spaceId: space } });
      const tables = await prisma.dataTable.findMany({
        where: { spaceId: space },
        include: { rows: true, botAccess: true, botLinks: true },
      });
      const people = tables.find((table) => table.name === "People")!;
      const deals = tables.find((table) => table.name === "Deals")!;
      expect(people.rows.map((row) => Object.values(row.values as object))).toEqual([
        ["Ada QUINCE"],
      ]);
      expect(people.defaultBotAccess).toBeNull();
      expect(people.botAccess).toMatchObject([{ botId: moved.id, permission: "read" }]);
      expect(deals.botLinks).toMatchObject([{ botId: moved.id }]);
      expect(deals.columns).toMatchObject([{ type: "link", linkTableId: people.id }]);
      expect(Object.values(deals.rows[0]!.values as object)).toEqual([people.rows[0]!.id]);

      const records = await prisma.collectionRecord.findMany({
        where: { spaceId: space },
        include: { outgoingRelations: true },
      });
      const linked = records.flatMap((record) => record.outgoingRelations);
      expect(linked).toHaveLength(1);
      expect(records.map((record) => record.id)).toContain(linked[0]!.toRecordId);

      const image = await prisma.pageImage.findFirstOrThrow({ where: { spaceId: space } });
      expect([...blobs.get(image.storageKey)!]).toEqual([1, 2, 3]);
      const version = await prisma.pageVersion.findFirstOrThrow({
        where: { pageId: image.pageId },
      });
      expect(version.images).toEqual({ chart: image.id });

      const user = await prisma.user.findUniqueOrThrow({ where: { id: target } });
      expect(user).toMatchObject({ timezone: "Pacific/Auckland", labs: ["tables"] });
      expect((await prisma.userProfile.findUnique({ where: { userId: target } }))?.content).toBe(
        "Likes PERSIMMON",
      );
      expect(
        await prisma.userActionApprovalRule.findMany({ where: { userId: target } }),
      ).toMatchObject([{ effect: "require_approval", matchValue: "send" }]);

      const credential = await prisma.userModelCredential.findFirstOrThrow({
        where: { userId: target },
      });
      const secret = await prisma.secret.findFirstOrThrow({ where: { id: credential.secretId } });
      expect(await secretStore.load(secret.ciphertext, secret.id)).toBe(MODEL_KEY);
      expect(
        await prisma.userModelRoleChoice.findMany({ where: { userId: target } }),
      ).toMatchObject([{ role: "main", credentialId: credential.id }]);
      const inSpace = await prisma.vaultCredential.findFirstOrThrow({
        where: { userId: target, spaceId: space },
      });
      expect(await openVaultValue(prisma, secretStore, inSpace)).toBe(SPACE_VALUE);
      const item = await prisma.vaultCredential.findFirstOrThrow({
        where: { userId: target, spaceId: null },
        include: { bots: true },
      });
      expect(item.policy).toBe("off");
      expect(item.bots.map((row) => row.botId)).toEqual([moved.id]);
      expect(await openVaultValue(prisma, secretStore, item)).toBe(VAULT_VALUE);
    });
  });

  it("imports without the passwords and keys when asked to, and lists them", async () => {
    const result = await load(await download(PASSPHRASE), { skipSecrets: true });
    expect(result.summary?.secrets).toBe(0);
    expect(result.actions?.addKeys).toEqual(expect.arrayContaining(["Work", "ElevenLabs"]));
  });
});
