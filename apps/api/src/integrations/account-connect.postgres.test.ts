import { AccountConnector, EncryptedSecretStore } from "@lares/adapters";
import type { Actor } from "@lares/contracts";
import { createDb, runAsSystem } from "@lares/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { connectAccount } from "./account-connect.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("connecting an account by password (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const actor = {
    userId: `account-user-${suffix}`,
    spaceId: `account-space-${suffix}`,
  } as Actor;
  const organizationId = `account-org-${suffix}`;
  const secrets = new EncryptedSecretStore("account-connect-test");
  // The server check is the connector's own, covered offline; this is about what gets saved.
  const connector = Object.create(AccountConnector.prototype) as AccountConnector<never>;
  connector.prepare = async (input) => ({ email: input.email, password: input.password }) as never;
  let db: ReturnType<typeof createDb>;
  let deps: RouterDeps;

  beforeAll(() =>
    runAsSystem("test fixture", async () => {
      db = createDb(databaseUrl!);
      const { userId, spaceId } = actor;
      await db.prisma.user.create({
        data: { id: userId, name: userId, email: `${userId}@lares.test`, emailVerified: true },
      });
      await db.prisma.organization.create({
        data: {
          id: organizationId,
          name: organizationId,
          slug: organizationId,
          createdAt: new Date(),
        },
      });
      await db.prisma.space.create({ data: { id: spaceId, organizationId, name: "Home" } });
      deps = {
        prisma: db.prisma,
        secrets,
        connectors: { managed: () => connector },
        events: { notifySpace: async () => {}, notify: async () => {} },
      } as unknown as RouterDeps;
    }),
  );
  afterAll(() =>
    runAsSystem("test cleanup", async () => {
      await db.prisma.organization.delete({ where: { id: organizationId } });
      await db.prisma.user.delete({ where: { id: actor.userId } });
      await db.prisma.$disconnect();
      await db.pool.end();
    }),
  );

  it("seals the password and replaces it when the address is connected again", () =>
    runAsSystem("test", async () => {
      const connect = (password: string, email: string) =>
        connectAccount(deps, { actor }, { kind: "email", preset: "gmail", email, password });
      const first = await connect("first-password", "Ada@example.com");
      const second = await connect("second-password", "ada@example.com");

      expect(second.id).toBe(first.id);
      const stored = await db.prisma.secret.findMany({ where: { userId: actor.userId } });
      expect(stored).toHaveLength(1);
      expect(stored[0]!.ciphertext).not.toContain("second-password");
      expect(await secrets.load(stored[0]!.ciphertext, stored[0]!.id)).toContain("second-password");
      expect(JSON.stringify(second)).not.toContain("second-password");
    }));

  it("removes a replaced password from a remote secret store", () =>
    runAsSystem("test", async () => {
      const removed: string[] = [];
      const remote = {
        put: secrets.put.bind(secrets),
        load: secrets.load.bind(secrets),
        isRemote: () => true,
        delete: async (_ref: string, id: string) => void removed.push(id),
      };
      const connect = (password: string) =>
        connectAccount(
          { ...deps, secrets: remote } as unknown as RouterDeps,
          { actor },
          { kind: "email", preset: "gmail", email: "grace@example.com", password },
        );
      await connect("first-password");
      const before = await db.prisma.secret.findMany({ where: { userId: actor.userId } });
      await connect("second-password");
      const after = await db.prisma.secret.findMany({ where: { userId: actor.userId } });

      expect(removed).toHaveLength(1);
      expect(before.map((row) => row.id)).toContain(removed[0]);
      expect(after.map((row) => row.id)).not.toContain(removed[0]);
    }));
});
