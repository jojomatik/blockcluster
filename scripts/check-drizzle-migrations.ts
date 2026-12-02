import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";

type Journal = {
  entries: Array<{ tag: string }>;
};

type ColumnSchema = {
  tableName: string;
  columnName: string;
  dataType: string;
  udtName: string;
  isNullable: "YES" | "NO";
  normalizedDefault: string | null;
};

const drizzleDir = path.resolve(process.cwd(), "drizzle");
const journalPath = path.resolve(drizzleDir, "meta/_journal.json");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readJournal(journalFilePath: string): Journal {
  if (!fs.existsSync(journalFilePath)) {
    fail(`Missing drizzle migration journal: ${journalFilePath}`);
  }
  return JSON.parse(fs.readFileSync(journalFilePath, "utf8")) as Journal;
}

function getExpectedSqlFiles(journal: Journal): string[] {
  return journal.entries.map(({ tag }) => `${tag}.sql`);
}

function listSqlFiles(directory: string): string[] {
  return fs
    .readdirSync(directory)
    .filter((entry) => /^\d+_.*\.sql$/.test(entry))
    .sort();
}

function normalizeDefaultExpression(value: string | null): string | null {
  if (value === null) return null;

  let normalized = value.trim().toLowerCase().replace(/\s+/g, "");
  while (normalized.startsWith("(") && normalized.endsWith(")")) {
    normalized = normalized.slice(1, -1);
  }
  return normalized;
}

// The generated migrations only contain what the schema declares. Policies reference the role and auth functions that the hand-written migrations create.
const generatedPrelude = `
  CREATE ROLE "blockcluster_app" NOLOGIN;
  CREATE SCHEMA "auth";
  CREATE FUNCTION "auth"."uid"() RETURNS text LANGUAGE sql AS 'SELECT NULL::text';
  CREATE FUNCTION "auth"."is_admin"() RETURNS boolean LANGUAGE sql AS 'SELECT false';
`;

async function applySqlMigrations(
  databaseDirectory: string,
  sqlDirectory: string,
  sqlFiles: string[],
  prelude?: string,
): Promise<PGlite> {
  const client = new PGlite(databaseDirectory);
  if (prelude) await client.exec(prelude);
  await sqlFiles.reduce<Promise<void>>((previous, migrationFile) => {
    return previous.then(async () => {
      const sql = fs.readFileSync(
        path.resolve(sqlDirectory, migrationFile),
        "utf8",
      );
      await client.exec(
        prelude
          ? sql.replace(
              'CREATE SCHEMA "auth";',
              'CREATE SCHEMA IF NOT EXISTS "auth";',
            )
          : sql,
      );
    });
  }, Promise.resolve());
  return client;
}

async function readSchemaColumns(client: PGlite): Promise<ColumnSchema[]> {
  const result = await client.query<{
    table_schema: string;
    table_name: string;
    column_name: string;
    data_type: string;
    udt_name: string;
    is_nullable: "YES" | "NO";
    column_default: string | null;
  }>(
    `SELECT
      table_schema,
      table_name,
      column_name,
      data_type,
      udt_name,
      is_nullable,
      column_default
    FROM information_schema.columns
    WHERE table_schema IN ('public', 'auth')
    ORDER BY table_schema, table_name, ordinal_position`,
  );

  return result.rows
    .map((row) => ({
      tableName: `${row.table_schema}.${row.table_name}`,
      columnName: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
      isNullable: row.is_nullable,
      normalizedDefault: normalizeDefaultExpression(row.column_default),
    }))
    .sort(
      (left, right) =>
        left.tableName.localeCompare(right.tableName) ||
        left.columnName.localeCompare(right.columnName),
    );
}

function ensureMigrationFilesMatchJournal(
  sqlDirectory: string,
  expectedSqlFiles: string[],
): void {
  for (const migrationFile of expectedSqlFiles) {
    const filePath = path.resolve(sqlDirectory, migrationFile);
    if (!fs.existsSync(filePath)) {
      fail(`Missing migration file referenced in journal: ${migrationFile}`);
    }
  }

  const expectedSet = new Set(expectedSqlFiles);
  for (const sqlFile of listSqlFiles(sqlDirectory)) {
    if (!expectedSet.has(sqlFile)) {
      fail(`Migration SQL file is not referenced by journal: ${sqlFile}`);
    }
  }
}

async function main(): Promise<void> {
  const sourceJournal = readJournal(journalPath);
  const sourceSqlFiles = getExpectedSqlFiles(sourceJournal);
  ensureMigrationFilesMatchJournal(drizzleDir, sourceSqlFiles);

  const tempRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "blockcluster-drizzle-check-"),
  );
  const generatedOutDir = path.join(tempRoot, "generated");
  fs.mkdirSync(generatedOutDir, { recursive: true });
  const tempDrizzleConfigPath = path.join(tempRoot, "drizzle.check.config.ts");
  fs.writeFileSync(
    tempDrizzleConfigPath,
    [
      "export default {",
      `  schema: ${JSON.stringify(path.resolve(process.cwd(), "server/db/schema.ts"))},`,
      `  out: ${JSON.stringify(generatedOutDir)},`,
      '  dialect: "postgresql",',
      "  strict: true,",
      "};",
      "",
    ].join("\n"),
    "utf8",
  );

  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["drizzle-kit", "generate", "--config", tempDrizzleConfigPath],
    { stdio: "pipe" },
  );

  const generatedJournalPath = path.resolve(
    generatedOutDir,
    "meta/_journal.json",
  );
  const generatedJournal = readJournal(generatedJournalPath);
  const generatedSqlFiles = getExpectedSqlFiles(generatedJournal);
  ensureMigrationFilesMatchJournal(generatedOutDir, generatedSqlFiles);

  const migratedDbDir = path.join(tempRoot, "migrated");
  const generatedDbDir = path.join(tempRoot, "generated-schema");
  const migratedClient = await applySqlMigrations(
    migratedDbDir,
    drizzleDir,
    sourceSqlFiles,
  );
  const generatedClient = await applySqlMigrations(
    generatedDbDir,
    generatedOutDir,
    generatedSqlFiles,
    generatedPrelude,
  );

  try {
    const migratedSchema = await readSchemaColumns(migratedClient);
    const generatedSchema = await readSchemaColumns(generatedClient);

    if (JSON.stringify(migratedSchema) !== JSON.stringify(generatedSchema)) {
      fail(
        [
          "Migration SQL schema does not match schema generated from server/db/schema.ts.",
          "Expected (generated from schema):",
          JSON.stringify(generatedSchema, null, 2),
          "Actual (from historical SQL migrations):",
          JSON.stringify(migratedSchema, null, 2),
        ].join("\n"),
      );
    }
  } finally {
    await migratedClient.close();
    await generatedClient.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }

  console.log(
    `Drizzle schema parity check passed (${sourceSqlFiles.length} historical migrations).`,
  );
}

try {
  await main();
} catch (error) {
  fail(
    `Drizzle migration check failed: ${error instanceof Error ? error.message : String(error)}`,
  );
}
