import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AuthStoreError,
  countUsers,
  createFirstAdmin,
  createSession,
  createUser,
  deleteExpiredSessions,
  deleteSession,
  deleteUser,
  findUserByUsername,
  getServerRoles,
  listUsers,
  resolveSession,
  setServerRoles,
  setUserPassword,
  updateUserRole,
  withContext,
  type DbContext,
} from "#server/db/auth_store.ts";
import {
  closeConfigStore,
  initializeConfigStore,
  reconcileServerConfigs,
  requireDatabase,
  upsertServerConfig,
  createDefaultPersistedServerConfig,
  getServerConfig,
} from "#server/db/config_store.ts";
import { runMigrations } from "#server/db/migrations.ts";
import {
  serverConfigs,
  serverRoles,
  sessions,
  users,
} from "#server/db/schema.ts";

const admin: DbContext = { userId: "admin", role: "admin" };
const alice: DbContext = { userId: "alice", role: "user" };
const bob: DbContext = { userId: "bob", role: "user" };

let basePath: string;

beforeEach(async () => {
  basePath = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-auth-"));
  await initializeConfigStore(basePath);
  await createFirstAdmin("admin", "Admin", "hash");
  await createUser(admin, {
    id: "alice",
    username: "alice",
    passwordHash: "h",
    role: "user",
  });
  await createUser(admin, {
    id: "bob",
    username: "bob",
    passwordHash: "h",
    role: "user",
  });
});

afterEach(async () => {
  await closeConfigStore();
  fs.rmSync(basePath, { recursive: true, force: true });
});

describe("first admin setup", () => {
  it("succeeds only once, even for concurrent calls", async () => {
    await closeConfigStore();
    const freshPath = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-"));
    await initializeConfigStore(freshPath);
    const results = await Promise.allSettled([
      createFirstAdmin("a", "first", "h"),
      createFirstAdmin("b", "second", "h"),
      createFirstAdmin("c", "third", "h"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const result of results) {
      if (result.status === "rejected")
        expect(result.reason).toMatchObject({ code: "setup_completed" });
    }
    expect(await countUsers()).toBe(1);
    fs.rmSync(freshPath, { recursive: true, force: true });
  });

  it("is rejected once a user exists", async () => {
    await expect(createFirstAdmin("x", "x", "h")).rejects.toBeInstanceOf(
      AuthStoreError,
    );
  });
});

describe("users", () => {
  it("finds users case-insensitively and rejects duplicate usernames", async () => {
    expect((await findUserByUsername("ALICE"))?.id).toBe("alice");
    await expect(
      createUser(admin, {
        id: "dup",
        username: "alice",
        passwordHash: "h",
        role: "user",
      }),
    ).rejects.toMatchObject({ code: "username_taken" });
  });

  it("protects the last admin from demotion and deletion", async () => {
    await expect(updateUserRole(admin, "admin", "user")).rejects.toMatchObject({
      code: "last_admin",
    });
    await expect(deleteUser(admin, "admin")).rejects.toMatchObject({
      code: "last_admin",
    });
    await updateUserRole(admin, "alice", "admin");
    await updateUserRole(admin, "admin", "user");
    expect((await findUserByUsername("admin"))?.role).toBe("user");
  });

  it("cascades deletion to sessions and server roles", async () => {
    await createSession(alice, "token", new Date(Date.now() + 60_000));
    await setServerRoles(admin, "alice", { survival: "viewer" });
    await deleteUser(admin, "alice");
    const db = requireDatabase();
    expect(await db.select().from(sessions)).toHaveLength(0);
    expect(await db.select().from(serverRoles)).toHaveLength(0);
  });

  it("changes a password and invalidates the sessions of the user", async () => {
    await createSession(alice, "token", new Date(Date.now() + 60_000));
    await setUserPassword(admin, "alice", "new-hash");
    expect((await findUserByUsername("alice"))?.passwordHash).toBe("new-hash");
    expect(await resolveSession("token")).toBeNull();
  });

  it("reports unknown users", async () => {
    await expect(deleteUser(admin, "missing")).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("sessions", () => {
  it("resolves valid sessions with server roles and ignores expired ones", async () => {
    await setServerRoles(admin, "alice", { survival: "operator" });
    await createSession(alice, "valid", new Date(Date.now() + 60_000));
    await createSession(alice, "expired", new Date(Date.now() - 60_000));
    expect(await resolveSession("valid")).toEqual({
      id: "alice",
      username: "alice",
      role: "user",
      serverRoles: { survival: "operator" },
    });
    expect(await resolveSession("expired")).toBeNull();
    await deleteExpiredSessions();
    expect(await requireDatabase().select().from(sessions)).toHaveLength(1);
    await deleteSession("valid");
    expect(await resolveSession("valid")).toBeNull();
  });
});

describe("row level security", () => {
  it("lets users only see their own user row, sessions and server roles", async () => {
    await setServerRoles(admin, "alice", { a: "viewer" });
    await setServerRoles(admin, "bob", { b: "manager" });
    await createSession(alice, "alice-token", new Date(Date.now() + 60_000));
    await createSession(bob, "bob-token", new Date(Date.now() + 60_000));

    const seen = await withContext(alice, async (tx) => ({
      users: (await tx.select().from(users)).map((row) => row.id),
      sessions: (await tx.select().from(sessions)).map((row) => row.tokenHash),
      roles: (await tx.select().from(serverRoles)).map((row) => row.userId),
    }));
    expect(seen).toEqual({
      users: ["alice"],
      sessions: ["alice-token"],
      roles: ["alice"],
    });
    expect(await getServerRoles(alice, "bob")).toEqual({});
    expect(await getServerRoles(admin, "bob")).toEqual({ b: "manager" });
    expect(await listUsers(admin)).toHaveLength(3);
    expect(await listUsers(alice)).toHaveLength(1);
  });

  it("exposes auth.uid() and limits server configs to linked servers", async () => {
    await setServerRoles(admin, "alice", { a: "viewer" });
    await requireDatabase().insert(serverConfigs).values({ serverName: "b" });
    const names = (ctx: typeof alice) =>
      withContext(ctx, async (tx) =>
        (await tx.select().from(serverConfigs)).map((row) => row.serverName),
      );
    expect(await names(alice)).toEqual(["a"]);
    expect(await names(bob)).toEqual([]);
    expect((await names(admin)).sort()).toEqual(["a", "b"]);
    const uid = await withContext(alice, async (tx) =>
      tx.execute(sql`select auth.uid() as uid`),
    );
    expect(uid.rows[0]).toEqual({ uid: "alice" });
  });

  it("denies non-admins from modifying users and server roles", async () => {
    await expect(
      createUser(alice, {
        id: "evil",
        username: "evil",
        passwordHash: "h",
        role: "admin",
      }),
    ).rejects.toThrow();
    await expect(
      setServerRoles(alice, "alice", { s: "manager" }),
    ).rejects.toThrow();
    await withContext(alice, async (tx) => {
      await tx.update(users).set({ role: "admin" });
    });
    expect((await findUserByUsername("alice"))?.role).toBe("user");
    expect(await getServerRoles(admin, "alice")).toEqual({});
  });

  it("does not let a user create sessions for someone else", async () => {
    await expect(
      withContext(alice, (tx) =>
        tx.insert(sessions).values({
          tokenHash: "x",
          userId: "bob",
          expiresAt: new Date(Date.now() + 60_000),
        }),
      ),
    ).rejects.toThrow();
  });

  it("runs unprivileged inside a context", async () => {
    const result = await withContext(alice, (tx) =>
      tx.execute(sql`select current_user as name`),
    );
    expect(result.rows[0]).toEqual({ name: "blockcluster_app" });
  });
});

describe("orphan reconciliation", () => {
  it("removes server roles of servers that stay missing", async () => {
    await upsertServerConfig("gone", createDefaultPersistedServerConfig());
    await setServerRoles(admin, "alice", { gone: "viewer", kept: "viewer" });
    const start = new Date("2026-01-01T00:00:00Z");
    await reconcileServerConfigs(["kept"], start);
    expect(await getServerRoles(admin, "alice")).toEqual({
      gone: "viewer",
      kept: "viewer",
    });
    await reconcileServerConfigs(["kept"], new Date("2026-02-01T00:00:00Z"));
    expect(await getServerRoles(admin, "alice")).toEqual({ kept: "viewer" });
  });
});

describe("migration of existing instances", () => {
  it("preserves users, sessions, roles and row security when moving auth tables", async () => {
    await closeConfigStore();
    const oldBase = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-old-"));
    const oldMigrations = fs.mkdtempSync(
      path.join(os.tmpdir(), "blockcluster-migrations-"),
    );
    const source = path.resolve(process.cwd(), "drizzle");
    fs.mkdirSync(path.join(oldMigrations, "meta"));
    for (const file of ["0000_initial.sql", "0001_auth.sql"]) {
      fs.copyFileSync(path.join(source, file), path.join(oldMigrations, file));
    }
    const journal = JSON.parse(
      fs.readFileSync(path.join(source, "meta/_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    fs.writeFileSync(
      path.join(oldMigrations, "meta/_journal.json"),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, 2) }),
    );
    const client = new PGlite(path.join(oldBase, "blockcluster.db"));
    await runMigrations(client, oldMigrations);
    await client.exec(`
      INSERT INTO public.users (id, username, password_hash, role)
        VALUES ('admin', 'Admin', 'hash', 'admin'), ('alice', 'Alice', 'hash', 'user');
      INSERT INTO public.sessions (token_hash, user_id, expires_at)
        VALUES ('alice-token', 'alice', '2099-01-01');
      INSERT INTO public.server_configs (server_name) VALUES ('survival');
      INSERT INTO public.server_roles (user_id, server_name, role)
        VALUES ('alice', 'survival', 'viewer'), ('alice', 'orphan', 'viewer');
    `);
    await client.close();

    await initializeConfigStore(oldBase);
    expect(await countUsers()).toBe(2);
    expect((await resolveSession("alice-token"))?.id).toBe("alice");
    expect(await getServerRoles(admin, "alice")).toEqual({
      survival: "viewer",
    });
    expect(
      await withContext(alice, (tx) => tx.select().from(users)),
    ).toHaveLength(1);
    expect(
      await withContext(admin, (tx) => tx.select().from(users)),
    ).toHaveLength(2);
    await deleteUser(admin, "alice");
    expect(await requireDatabase().select().from(sessions)).toHaveLength(0);
    expect(await getServerRoles(admin, "alice")).toEqual({});

    await closeConfigStore();
    fs.rmSync(oldBase, { recursive: true, force: true });
    fs.rmSync(oldMigrations, { recursive: true, force: true });
  });

  it("adds the auth tables to a database created before authentication existed", async () => {
    await closeConfigStore();
    const oldBase = fs.mkdtempSync(path.join(os.tmpdir(), "blockcluster-old-"));
    const oldMigrations = fs.mkdtempSync(
      path.join(os.tmpdir(), "blockcluster-migrations-"),
    );
    const source = path.resolve(process.cwd(), "drizzle");
    fs.mkdirSync(path.join(oldMigrations, "meta"));
    fs.copyFileSync(
      path.join(source, "0000_initial.sql"),
      path.join(oldMigrations, "0000_initial.sql"),
    );
    const journal = JSON.parse(
      fs.readFileSync(path.join(source, "meta/_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    fs.writeFileSync(
      path.join(oldMigrations, "meta/_journal.json"),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }),
    );
    const client = new PGlite(path.join(oldBase, "blockcluster.db"));
    await runMigrations(client, oldMigrations);
    await client.exec(
      "INSERT INTO server_configs (server_name, autostart) VALUES ('legacy', true)",
    );
    await client.close();

    await initializeConfigStore(oldBase);
    expect((await getServerConfig("legacy")).autostart).toBe(true);
    expect(await countUsers()).toBe(0);
    await createFirstAdmin("first", "first", "h");
    expect(await countUsers()).toBe(1);

    fs.rmSync(oldBase, { recursive: true, force: true });
    fs.rmSync(oldMigrations, { recursive: true, force: true });
  });
});
