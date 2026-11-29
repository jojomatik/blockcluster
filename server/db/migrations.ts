import fs from "node:fs";
import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";

const migrationStateTable = "blockcluster_migrations";
const migrationJournalPath = path.resolve(
  process.cwd(),
  "drizzle/meta/_journal.json",
);
const migrationDirectoryPath = path.resolve(process.cwd(), "drizzle");

export interface MigrationStep {
  version: string;
  sqlFile: string;
}

function readMigrationSql(sqlFile: string): string {
  return fs.readFileSync(path.resolve(migrationDirectoryPath, sqlFile), "utf8");
}

function escapeSqlString(value: string): string {
  return value.replace(/'/g, "''");
}

export function getMigrationPlan(): MigrationStep[] {
  const journal = JSON.parse(fs.readFileSync(migrationJournalPath, "utf8")) as {
    entries: Array<{ tag: string }>;
  };

  return journal.entries.map((entry) => ({
    version: entry.tag,
    sqlFile: `${entry.tag}.sql`,
  }));
}

export async function runMigrations(
  client: PGlite,
  migrations: MigrationStep[] = getMigrationPlan(),
): Promise<void> {
  await client.exec(
    `CREATE TABLE IF NOT EXISTS ${migrationStateTable} (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  );
  const appliedRows = await client.query<{ version: string }>(
    `SELECT version FROM ${migrationStateTable}`,
  );
  const applied = new Set(appliedRows.rows.map(({ version }) => version));

  for (const migration of migrations) {
    if (applied.has(migration.version)) continue;

    await client.exec("BEGIN");
    try {
      await client.exec(readMigrationSql(migration.sqlFile));
      await client.exec(
        `INSERT INTO ${migrationStateTable} (version) VALUES ('${escapeSqlString(migration.version)}')`,
      );
      await client.exec("COMMIT");
    } catch (error) {
      await client.exec("ROLLBACK");
      throw new Error(
        `Failed to apply migration ${migration.version}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
}
