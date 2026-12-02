import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import {
  closeConfigStore,
  createDefaultPersistedServerConfig,
  getDbTablePage,
  getServerConfig,
  hasServerConfig,
  initializeConfigStore,
  listDbTables,
  reconcileServerConfigs,
  upsertServerConfig,
} from "#server/db/config_store.ts";
import { createFirstAdmin, createUser } from "#server/db/auth_store.ts";
import { runMigrations } from "#server/db/migrations.ts";

vi.mock("../../../server/components/java_runtime", () => ({
  getJavaRuntimes: () => [{ path: "/default/java", isDefault: true }],
}));

function createBasePath(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-config-store-"));
}

function getMigrationCountFromJournal(): number {
  const journalPath = path.resolve(process.cwd(), "drizzle/meta/_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: unknown[];
  };
  return journal.entries.length;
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
        pauseOnIdle: { enable: true, timeout: 0.5 },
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
      pauseOnIdle: { enable: true, timeout: 0.5 },
      javaPath: "/java/custom",
    });
  }, 15000);

  it("keeps Java runtime unset in DB when a legacy config omits it", async () => {
    const basePath = createBasePath();
    const serverPath = path.join(basePath, "legacy-server");
    fs.mkdirSync(serverPath);
    fs.writeFileSync(
      path.join(serverPath, "blockcluster.cfg"),
      JSON.stringify({ creationPort: 25577 }),
    );

    await initializeConfigStore(basePath);

    expect(await getServerConfig("legacy-server")).toMatchObject({
      creationPort: 25577,
      javaPath: null,
    });
  }, 15000);

  it("retries an incomplete import after the database file was created", async () => {
    const basePath = createBasePath();
    const firstServerPath = path.join(basePath, "first-server");
    const secondServerPath = path.join(basePath, "second-server");
    fs.mkdirSync(firstServerPath);
    fs.mkdirSync(secondServerPath);
    fs.writeFileSync(
      path.join(firstServerPath, "blockcluster.cfg"),
      JSON.stringify({ creationPort: 25577 }),
    );
    fs.writeFileSync(
      path.join(secondServerPath, "blockcluster.cfg"),
      "{ invalid json",
    );

    await expect(initializeConfigStore(basePath)).rejects.toThrow();
    expect(await hasServerConfig("first-server")).toBe(false);

    fs.writeFileSync(
      path.join(secondServerPath, "blockcluster.cfg"),
      JSON.stringify({ creationPort: 25578 }),
    );
    await initializeConfigStore(basePath);

    expect(await getServerConfig("first-server")).toMatchObject({
      creationPort: 25577,
    });
    expect(await getServerConfig("second-server")).toMatchObject({
      creationPort: 25578,
    });
    expect(fs.existsSync(path.join(firstServerPath, "blockcluster.cfg"))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(secondServerPath, "blockcluster.cfg"))).toBe(
      false,
    );
  }, 15000);

  it("retries legacy file cleanup after an interrupted cleanup", async () => {
    const basePath = createBasePath();
    const serverPath = path.join(basePath, "legacy-server");
    const configPath = path.join(serverPath, "blockcluster.cfg");
    fs.mkdirSync(serverPath);
    fs.writeFileSync(configPath, JSON.stringify({ creationPort: 25577 }));
    const removeFile = vi.spyOn(fs, "rmSync").mockImplementationOnce(() => {
      throw new Error("cleanup interrupted");
    });

    await expect(initializeConfigStore(basePath)).rejects.toThrow(
      "cleanup interrupted",
    );
    expect(await getServerConfig("legacy-server")).toMatchObject({
      creationPort: 25577,
    });
    removeFile.mockRestore();
    await closeConfigStore();
    await initializeConfigStore(basePath);

    expect(fs.existsSync(configPath)).toBe(false);
    expect(await getServerConfig("legacy-server")).toMatchObject({
      creationPort: 25577,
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

describe("db viewer helpers", () => {
  it("lists tables and pages and sorts rows, rejecting unknown names", async () => {
    await initializeConfigStore(createBasePath());
    await upsertServerConfig("b", {
      ...createDefaultPersistedServerConfig(),
      autostart: true,
    });
    await upsertServerConfig("a", createDefaultPersistedServerConfig());

    expect(await listDbTables()).toContain("server_configs");

    const sorted = await getDbTablePage("server_configs", {
      page: 1,
      itemsPerPage: 1,
      sortBy: "server_name",
      sortOrder: "desc",
    });
    expect(sorted?.total).toBe(2);
    expect(sorted?.columns).toContain("server_name");
    expect(sorted?.rows.map((row) => row.server_name)).toEqual(["b"]);

    const second = await getDbTablePage("server_configs", {
      page: 2,
      itemsPerPage: 1,
      sortBy: "server_name",
      sortOrder: "desc",
    });
    expect(second?.rows.map((row) => row.server_name)).toEqual(["a"]);

    const ascending = await getDbTablePage("server_configs", {
      page: 1,
      itemsPerPage: 10,
      sortBy: "server_name",
    });
    expect(ascending?.rows.map((row) => row.server_name)).toEqual(["a", "b"]);

    expect(
      await getDbTablePage('server_configs"; DROP TABLE x; --', {
        page: 1,
        itemsPerPage: 10,
      }),
    ).toBeUndefined();
    const ignoredSort = await getDbTablePage("server_configs", {
      page: 1,
      itemsPerPage: 10,
      sortBy: "nope; DROP TABLE x",
    });
    expect(ignoredSort?.total).toBe(2);
  }, 15000);
});

describe("db viewer impersonation", () => {
  it("applies row level security for the impersonated user", async () => {
    await initializeConfigStore(createBasePath());
    await createFirstAdmin("admin", "admin", "h");
    await createUser(
      { userId: "admin", role: "admin" },
      { id: "alice", username: "alice", passwordHash: "h", role: "user" },
    );
    const options = { page: 1, itemsPerPage: 10 };

    expect((await getDbTablePage("users", options))?.total).toBe(2);
    const asAlice = await getDbTablePage("users", {
      ...options,
      impersonateUserId: "alice",
    });
    expect(asAlice?.rows.map((row) => row.id)).toEqual(["alice"]);
    expect(
      (
        await getDbTablePage("users", {
          ...options,
          impersonateUserId: "admin",
        })
      )?.total,
    ).toBe(2);
  }, 15000);

  it("hides restricted tables on request", async () => {
    await initializeConfigStore(createBasePath());
    const options = { page: 1, itemsPerPage: 10 };
    expect(await listDbTables()).toContain("sessions");
    const visible = await listDbTables(true);
    expect(visible).toContain("server_configs");
    for (const name of ["users", "server_roles", "sessions"]) {
      expect(visible).not.toContain(name);
      expect(
        await getDbTablePage(name, { ...options, hideRestricted: true }),
      ).toBeUndefined();
    }
  }, 15000);
});

describe("migration runner", () => {
  it("applies the bundled migration set", async () => {
    const dbPath = fs.mkdtempSync(
      path.join(os.tmpdir(), "blockcluster-migrations-"),
    );
    const client = new PGlite(dbPath);
    await runMigrations(client);

    const migrationCount = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM drizzle.__drizzle_migrations",
    );
    expect(migrationCount.rows[0]?.count).toBe(
      String(getMigrationCountFromJournal()),
    );

    const hasMissingSince = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'server_configs' AND column_name = 'missing_since'",
    );
    expect(hasMissingSince.rows).toHaveLength(1);

    await client.close();
  }, 15000);
});
