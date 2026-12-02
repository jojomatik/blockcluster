import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { runMigrations } from "./migrations";
import {
  legacyConfigCleanup,
  legacyConfigImportState,
  type ServerConfigRow,
  serverConfigs,
  serverRoles,
} from "./schema";

export interface PersistedServerConfig {
  creationPort: number | null;
  flags: string[];
  autostart: boolean;
  pauseOnIdle: {
    enable: boolean;
    timeout: number;
  };
  javaPath: string | null;
}

const defaultPauseOnIdle: PersistedServerConfig["pauseOnIdle"] = {
  enable: false,
  timeout: 300,
};

export function createDefaultPersistedServerConfig(): PersistedServerConfig {
  return {
    creationPort: null,
    flags: [],
    autostart: false,
    pauseOnIdle: { ...defaultPauseOnIdle },
    javaPath: null,
  };
}

const orphanGracePeriodMs = 7 * 24 * 60 * 60 * 1000;

let client: PGlite | undefined;
let database: ReturnType<typeof drizzle> | undefined;
let initializedPath: string | undefined;

function getDbPath(basePath: string): string {
  return path.join(basePath, "blockcluster.db");
}

function toPersistedServerConfig(
  row: ServerConfigRow | undefined,
): PersistedServerConfig {
  if (!row) return createDefaultPersistedServerConfig();
  return {
    creationPort: row.creationPort,
    flags: Array.isArray(row.flags)
      ? row.flags.filter((entry): entry is string => typeof entry === "string")
      : [],
    autostart: row.autostart,
    pauseOnIdle: {
      enable: row.pauseOnIdleEnable,
      timeout: row.pauseOnIdleTimeout,
    },
    javaPath: row.javaPath ?? null,
  };
}

function toRow(serverName: string, config: PersistedServerConfig) {
  return {
    serverName,
    creationPort: config.creationPort,
    missingSince: null,
    flags: config.flags,
    autostart: config.autostart,
    pauseOnIdleEnable: config.pauseOnIdle.enable,
    pauseOnIdleTimeout: config.pauseOnIdle.timeout,
    javaPath: config.javaPath,
    updatedAt: new Date(),
  };
}

function parseLegacyPort(...values: Array<unknown>): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isInteger(value)) {
      return value;
    }
  }
  return null;
}

function parseLegacyConfig(content: string): PersistedServerConfig {
  const parsed = JSON.parse(content) as {
    creationPort?: unknown;
    port?: unknown;
    flags?: unknown;
    autostart?: unknown;
    pauseOnIdle?: { enable?: unknown; timeout?: unknown };
    javaPath?: unknown;
  };
  const configuredPort = parseLegacyPort(parsed.creationPort, parsed.port);
  const timeout = parsed.pauseOnIdle?.timeout;
  return {
    creationPort: configuredPort,
    flags: Array.isArray(parsed.flags)
      ? parsed.flags.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [],
    autostart: parsed.autostart === true,
    pauseOnIdle: {
      enable: parsed.pauseOnIdle?.enable === true,
      timeout:
        typeof timeout === "number" && Number.isFinite(timeout) ? timeout : 300,
    },
    javaPath:
      parsed.javaPath === undefined
        ? null
        : typeof parsed.javaPath === "string"
          ? parsed.javaPath
          : null,
  };
}

function findLegacyConfigFiles(
  basePath: string,
): Array<{ serverName: string; filePath: string }> {
  if (!fs.existsSync(basePath)) return [];

  const files: Array<{ serverName: string; filePath: string }> = [];
  for (const entry of fs.readdirSync(basePath)) {
    const serverPath = path.join(basePath, entry);
    if (!fs.existsSync(serverPath) || !fs.lstatSync(serverPath).isDirectory())
      continue;
    const filePath = path.join(serverPath, "blockcluster.cfg");
    if (fs.existsSync(filePath) && fs.lstatSync(filePath).isFile()) {
      files.push({ serverName: entry, filePath });
    }
  }
  return files;
}

export function requireDatabase() {
  if (!database) throw new Error("Configuration database is not initialized");
  return database;
}

async function resumeLegacyConfigImport(basePath: string): Promise<void> {
  const db = requireDatabase();
  const [importState] = await db
    .select()
    .from(legacyConfigImportState)
    .limit(1);

  if (!importState?.completed) {
    const legacyConfigs = findLegacyConfigFiles(basePath).map(
      ({ serverName, filePath }) => ({
        serverName,
        filePath,
        config: parseLegacyConfig(fs.readFileSync(filePath, "utf8")),
      }),
    );

    await db.transaction(async (transaction) => {
      for (const { serverName, config } of legacyConfigs) {
        await transaction
          .insert(serverConfigs)
          .values({ ...toRow(serverName, config), createdAt: new Date() })
          .onConflictDoUpdate({
            target: serverConfigs.serverName,
            set: toRow(serverName, config),
          });
      }

      if (legacyConfigs.length > 0) {
        const importedRows = await transaction
          .select()
          .from(serverConfigs)
          .where(
            inArray(
              serverConfigs.serverName,
              legacyConfigs.map(({ serverName }) => serverName),
            ),
          );
        const rowsByName = new Map(
          importedRows.map((row) => [row.serverName, row]),
        );
        for (const { serverName, config } of legacyConfigs) {
          const row = rowsByName.get(serverName);
          if (
            !row ||
            row.creationPort !== config.creationPort ||
            JSON.stringify(row.flags) !== JSON.stringify(config.flags) ||
            row.autostart !== config.autostart ||
            row.pauseOnIdleEnable !== config.pauseOnIdle.enable ||
            row.pauseOnIdleTimeout !== config.pauseOnIdle.timeout ||
            row.javaPath !== config.javaPath
          ) {
            throw new Error(
              `Legacy config import failed validation for "${serverName}".`,
            );
          }
        }
      }

      if (legacyConfigs.length > 0) {
        await transaction
          .insert(legacyConfigCleanup)
          .values(legacyConfigs.map(({ filePath }) => ({ filePath })))
          .onConflictDoNothing();
      }
      await transaction
        .update(legacyConfigImportState)
        .set({ completed: true })
        .where(eq(legacyConfigImportState.id, 1));
    });
  }

  const pendingCleanup = await db.select().from(legacyConfigCleanup);
  for (const { filePath } of pendingCleanup) {
    fs.rmSync(filePath, { force: true });
    await db
      .delete(legacyConfigCleanup)
      .where(eq(legacyConfigCleanup.filePath, filePath));
  }
}

export async function initializeConfigStore(basePath: string): Promise<void> {
  const dbPath = getDbPath(basePath);

  if (!(database && initializedPath === dbPath)) {
    if (client) {
      await client.close();
    }

    client = new PGlite(dbPath);
    database = drizzle(client);

    await runMigrations(client);
    initializedPath = dbPath;
  }

  await resumeLegacyConfigImport(basePath);
}

export async function reconcileServerConfigs(
  existingServerNames: string[],
  now = new Date(),
): Promise<void> {
  const names = new Set(existingServerNames);
  const rows = await requireDatabase()
    .select({
      serverName: serverConfigs.serverName,
      missingSince: serverConfigs.missingSince,
    })
    .from(serverConfigs);

  const clearMissingSince: string[] = [];
  const setMissingSince: string[] = [];
  const deleteConfigs: string[] = [];

  for (const row of rows) {
    if (names.has(row.serverName)) {
      if (row.missingSince !== null) {
        clearMissingSince.push(row.serverName);
      }
      continue;
    }

    if (row.missingSince === null) {
      setMissingSince.push(row.serverName);
      continue;
    }

    if (now.getTime() - row.missingSince.getTime() >= orphanGracePeriodMs) {
      deleteConfigs.push(row.serverName);
    }
  }

  if (clearMissingSince.length > 0) {
    await requireDatabase()
      .update(serverConfigs)
      .set({ missingSince: null, updatedAt: now })
      .where(inArray(serverConfigs.serverName, clearMissingSince));
  }

  if (setMissingSince.length > 0) {
    await requireDatabase()
      .update(serverConfigs)
      .set({ missingSince: now, updatedAt: now })
      .where(inArray(serverConfigs.serverName, setMissingSince));
  }

  if (deleteConfigs.length > 0) {
    await requireDatabase()
      .delete(serverConfigs)
      .where(inArray(serverConfigs.serverName, deleteConfigs));
    await requireDatabase()
      .delete(serverRoles)
      .where(inArray(serverRoles.serverName, deleteConfigs));
  }
}

export async function closeConfigStore(): Promise<void> {
  if (!client) return;
  await client.close();
  client = undefined;
  database = undefined;
  initializedPath = undefined;
}

export interface DbTablePage {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
}

export interface DbTablePageOptions {
  page: number;
  itemsPerPage: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
  /** If set, rows are read as this user with row level security applied. */
  impersonateUserId?: string;
  /** If set, tables in `RESTRICTED_DB_TABLES` are treated as non-existent. */
  hideRestricted?: boolean;
}

/** Tables that are only visible to admins in the database viewer. */
export const RESTRICTED_DB_TABLES = ["users", "server_roles", "sessions"];

function requireClient(): PGlite {
  if (!client) throw new Error("Configuration database is not initialized");
  return client;
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function toJsonValue(value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

/**
 * Lists the tables of the `public` schema.
 *
 * @param hideRestricted whether to omit the tables in `RESTRICTED_DB_TABLES`.
 */
export async function listDbTables(hideRestricted = false): Promise<string[]> {
  const result = await requireClient().query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  );
  return result.rows
    .map((row) => row.table_name)
    .filter((name) => !hideRestricted || !RESTRICTED_DB_TABLES.includes(name));
}

/**
 * Reads one page of a table. Returns `undefined` if the table does not exist.
 * The table and sort column are only used if they exist in the database. With `impersonateUserId`, the read runs as
 * the unprivileged app role for that user, so row level security applies.
 *
 * @param table the name of the table.
 * @param options pagination and sorting options.
 */
export async function getDbTablePage(
  table: string,
  options: DbTablePageOptions,
): Promise<DbTablePage | undefined> {
  const db = requireClient();
  if (!(await listDbTables(options.hideRestricted)).includes(table))
    return undefined;

  const columnResult = await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table],
  );
  const columns = columnResult.rows.map((row) => row.column_name);

  const quotedTable = quoteIdentifier(table);
  const sortDirection = options.sortOrder === "desc" ? "DESC" : "ASC";
  const orderBy =
    options.sortBy && columns.includes(options.sortBy)
      ? `${quoteIdentifier(options.sortBy)} ${sortDirection}`
      : "ctid";
  const offset = (options.page - 1) * options.itemsPerPage;

  const { rowResult, countResult } = await db.transaction(async (tx) => {
    if (options.impersonateUserId) {
      await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [
        options.impersonateUserId,
      ]);
      await tx.query(`SET LOCAL ROLE blockcluster_app`);
    }
    return {
      rowResult: await tx.query<Record<string, unknown>>(
        `SELECT * FROM ${quotedTable} ORDER BY ${orderBy} LIMIT $1 OFFSET $2`,
        [options.itemsPerPage, offset],
      ),
      countResult: await tx.query<{ total: string | number | bigint }>(
        `SELECT count(*) AS total FROM ${quotedTable}`,
      ),
    };
  });

  return {
    columns,
    rows: rowResult.rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, toJsonValue(value)]),
      ),
    ),
    total: Number(countResult.rows[0]?.total ?? 0),
  };
}

export async function getServerConfig(
  serverName: string,
): Promise<PersistedServerConfig> {
  const rows = await requireDatabase()
    .select()
    .from(serverConfigs)
    .where(eq(serverConfigs.serverName, serverName))
    .limit(1);
  return toPersistedServerConfig(rows[0]);
}

export async function upsertServerConfig(
  serverName: string,
  config: PersistedServerConfig,
): Promise<void> {
  const row = toRow(serverName, config);
  await requireDatabase()
    .insert(serverConfigs)
    .values({ ...row, createdAt: new Date() })
    .onConflictDoUpdate({
      target: serverConfigs.serverName,
      set: row,
    });
}

export async function updateServerCreationPort(
  serverName: string,
  creationPort: number | null,
): Promise<void> {
  const existing = await getServerConfig(serverName);
  await upsertServerConfig(serverName, {
    ...existing,
    creationPort,
  });
}

export async function hasConfigStore(): Promise<boolean> {
  const rows = await requireDatabase()
    .select({ serverName: serverConfigs.serverName })
    .from(serverConfigs)
    .limit(1);
  return rows.length > 0;
}

export async function hasServerConfig(serverName: string): Promise<boolean> {
  const rows = await requireDatabase()
    .select({ serverName: serverConfigs.serverName })
    .from(serverConfigs)
    .where(eq(serverConfigs.serverName, serverName))
    .limit(1);
  return rows.length > 0;
}
