import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import {
  closeConfigStore,
  getServerConfig,
  hasServerConfig,
  initializeConfigStore,
  reconcileServerConfigs,
  upsertServerConfig,
} from "../../../server/db/config_store";
import { runMigrations } from "../../../server/db/migrations";

function createBasePath(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-config-store-"));
}

type MigrationJournal = {
  version: string;
  dialect: string;
  entries: Array<{
    idx: number;
    version: string;
    when: number;
    tag: string;
    breakpoints: boolean;
  }>;
};

function createTempMigrationsFolder(
  transformJournal?: (journal: MigrationJournal) => MigrationJournal,
): string {
  const sourceMigrationsPath = path.resolve(process.cwd(), "drizzle");
  const tempMigrationsPath = fs.mkdtempSync(
    path.join(os.tmpdir(), "blockcluster-migrations-fixture-"),
  );
  fs.cpSync(sourceMigrationsPath, tempMigrationsPath, { recursive: true });

  if (!transformJournal) return tempMigrationsPath;

  const journalPath = path.join(tempMigrationsPath, "meta/_journal.json");
  const journal = JSON.parse(
    fs.readFileSync(journalPath, "utf8"),
  ) as MigrationJournal;
  fs.writeFileSync(
    journalPath,
    JSON.stringify(transformJournal(journal), null, 2),
    "utf8",
  );

  return tempMigrationsPath;
}

afterEach(async () => {
  await closeConfigStore();
});

describe("config store bootstrap", () => {
  it("imports legacy config on first start and deletes legacy files", async () => {
    const basePath = createBasePath();
    const serverPath = path.join(basePath, "legacy-server");
    fs.mkdirSync(serverPath);
    fs.writeFileSync(
      path.join(serverPath, "blockcluster.cfg"),
      JSON.stringify({
        creationPort: 25577,
        flags: ["-Xmx2G"],
        autostart: true,
        pauseOnIdle: { enable: true, timeout: 45 },
        javaPath: "/java/custom",
      }),
    );

    await initializeConfigStore(basePath);

    expect(fs.existsSync(path.join(serverPath, "blockcluster.cfg"))).toBe(
      false,
    );
    expect(await getServerConfig("legacy-server")).toEqual({
      creationPort: 25577,
      flags: ["-Xmx2G"],
      autostart: true,
      pauseOnIdle: { enable: true, timeout: 45 },
      javaPath: "/java/custom",
    });
  }, 15000);

  it("is idempotent across restarts", async () => {
    const basePath = createBasePath();
    fs.mkdirSync(path.join(basePath, "srv"));

    await initializeConfigStore(basePath);
    await upsertServerConfig("srv", {
      creationPort: 29999,
      flags: ["-Xmx1G"],
      autostart: false,
      pauseOnIdle: { enable: false, timeout: 300 },
      javaPath: null,
    });
    await closeConfigStore();

    await initializeConfigStore(basePath);

    expect(await getServerConfig("srv")).toEqual({
      creationPort: 29999,
      flags: ["-Xmx1G"],
      autostart: false,
      pauseOnIdle: { enable: false, timeout: 300 },
      javaPath: null,
    });
  }, 15000);

  it("marks missing configs and clears the marker when the directory returns", async () => {
    const basePath = createBasePath();
    fs.mkdirSync(path.join(basePath, "present"));
    await initializeConfigStore(basePath);
    await upsertServerConfig("present", {
      creationPort: 25565,
      flags: [],
      autostart: false,
      pauseOnIdle: { enable: false, timeout: 300 },
      javaPath: null,
    });
    await upsertServerConfig("missing", {
      creationPort: 25566,
      flags: [],
      autostart: false,
      pauseOnIdle: { enable: false, timeout: 300 },
      javaPath: null,
    });

    const now = new Date("2026-11-29T00:00:00.000Z");
    await reconcileServerConfigs(["present"], now);
    expect(await hasServerConfig("missing")).toBe(true);

    await reconcileServerConfigs(["present", "missing"], now);
    expect(await hasServerConfig("missing")).toBe(true);
  }, 15000);

  it("deletes configs missing for more than a week", async () => {
    const basePath = createBasePath();
    await initializeConfigStore(basePath);
    await upsertServerConfig("orphan", {
      creationPort: 25565,
      flags: [],
      autostart: false,
      pauseOnIdle: { enable: false, timeout: 300 },
      javaPath: null,
    });

    const firstSeenMissing = new Date("2026-11-01T00:00:00.000Z");
    await reconcileServerConfigs([], firstSeenMissing);
    await reconcileServerConfigs([], new Date("2026-11-07T23:59:59.000Z"));
    expect(await getServerConfig("orphan")).toEqual(
      expect.objectContaining({ creationPort: 25565 }),
    );

    await reconcileServerConfigs([], new Date("2026-11-08T00:00:00.000Z"));
    expect(await getServerConfig("orphan")).toEqual({
      creationPort: null,
      flags: [],
      autostart: false,
      pauseOnIdle: { enable: false, timeout: 300 },
      javaPath: null,
    });
  }, 15000);
});

describe("migration runner", () => {
  it("upgrades from an older schema version", async () => {
    const dbPath = fs.mkdtempSync(
      path.join(os.tmpdir(), "blockcluster-migrations-"),
    );
    const client = new PGlite(dbPath);
    const initialOnlyMigrationsFolder = createTempMigrationsFolder(
      (journal) => ({
        ...journal,
        entries: journal.entries.slice(0, 1),
      }),
    );

    await runMigrations(client, initialOnlyMigrationsFolder);
    await runMigrations(client);

    const applied = await client.query<{ created_at: number }>(
      "SELECT created_at FROM drizzle.__drizzle_migrations ORDER BY created_at",
    );
    expect(applied.rows).toHaveLength(3);

    await client.close();
  }, 15000);

  it("rolls back failed migrations", async () => {
    const dbPath = fs.mkdtempSync(
      path.join(os.tmpdir(), "blockcluster-migrations-rollback-"),
    );
    const client = new PGlite(dbPath);
    const brokenMigrationsFolder = createTempMigrationsFolder((journal) => ({
      ...journal,
      entries: [
        journal.entries[0] as MigrationJournal["entries"][number],
        {
          idx: 1,
          version: journal.version,
          when: (journal.entries[0]?.when ?? Date.now()) + 1,
          tag: "0001_broken",
          breakpoints: true,
        },
      ],
    }));
    fs.writeFileSync(
      path.join(brokenMigrationsFolder, "0001_broken.sql"),
      "THIS IS INVALID SQL;",
      "utf8",
    );

    await expect(
      runMigrations(client, brokenMigrationsFolder),
    ).rejects.toThrow();

    const applied = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations",
    );
    expect(applied.rows[0]?.count).toBe("0");

    const markerTable = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'server_configs'",
    );
    expect(markerTable.rows).toHaveLength(0);

    await client.close();
  }, 15000);

  it("runs manual SQL migration files", async () => {
    const dbPath = fs.mkdtempSync(
      path.join(os.tmpdir(), "blockcluster-migrations-manual-step-"),
    );
    const client = new PGlite(dbPath);

    await runMigrations(client);

    const markerTable = await client.query<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_name = 'migration_markers'",
    );
    expect(markerTable.rows).toHaveLength(1);

    await client.close();
  }, 15000);
});
