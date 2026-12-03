import type { DbClient, DbQueryable, DbTablePage } from "../types";

export interface DbListOptions {
  /**
   * The database schemas to read from. Defaults to `["public"]`. Tables of the first schema are named by their bare
   * name, tables of the other schemas as `schema.table`.
   */
  schemas?: string[];
  /**
   * Tables that are treated as non-existent if `hideRestricted` is set. Entries are table names (of the first
   * schema), `schema.table` or `schema.*` for a whole schema.
   */
  restrictedTables?: string[];
  hideRestricted?: boolean;
  /** Runs before checking the effective database role's table privileges. */
  impersonate?: (tx: DbQueryable) => Promise<void>;
}

export interface DbTablePageOptions extends DbListOptions {
  page: number;
  itemsPerPage: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

export class DbTablePermissionError extends Error {
  constructor(cause: unknown) {
    super("Permission denied to read table", { cause });
    this.name = "DbTablePermissionError";
  }
}

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function toJsonValue(value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

function isRestricted(
  restrictedTables: string[],
  schema: string,
  table: string,
  primarySchema: string,
): boolean {
  return (
    restrictedTables.includes(`${schema}.${table}`) ||
    restrictedTables.includes(`${schema}.*`) ||
    (schema === primarySchema && restrictedTables.includes(table))
  );
}

async function listQualifiedTables(
  client: DbClient,
  options: DbListOptions,
): Promise<{ name: string; schema: string; table: string }[]> {
  const {
    schemas = ["public"],
    restrictedTables = [],
    hideRestricted,
  } = options;
  const primarySchema = schemas[0] ?? "public";
  const result = await client.query<{
    table_schema: string;
    table_name: string;
  }>(
    `SELECT table_schema, table_name FROM information_schema.tables
     WHERE table_schema = ANY($1::text[]) AND table_type = 'BASE TABLE'`,
    [schemas],
  );
  return result.rows
    .filter(
      (row) =>
        !hideRestricted ||
        !isRestricted(
          restrictedTables,
          row.table_schema,
          row.table_name,
          primarySchema,
        ),
    )
    .map((row) => ({
      name:
        row.table_schema === primarySchema
          ? row.table_name
          : `${row.table_schema}.${row.table_name}`,
      schema: row.table_schema,
      table: row.table_name,
    }))
    .sort((a, b) => {
      const schemaOrder = schemas.indexOf(a.schema) - schemas.indexOf(b.schema);
      if (schemaOrder !== 0) return schemaOrder;
      if (a.table < b.table) return -1;
      if (a.table > b.table) return 1;
      return 0;
    });
}

/**
 * Lists the base tables of the configured schemas.
 */
export async function listTables(
  client: DbClient,
  options: DbListOptions = {},
): Promise<string[]> {
  const tables = await listQualifiedTables(client, options);
  const impersonate = options.impersonate;
  if (!impersonate) return tables.map((entry) => entry.name);

  const accessible = await client.transaction(async (tx) => {
    await impersonate(tx);
    return tx.query<{ table_schema: string; table_name: string }>(
      `SELECT n.nspname AS table_schema, c.relname AS table_name
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = ANY($1::text[])
         AND c.relkind IN ('r', 'p')
         AND has_schema_privilege(n.oid, 'USAGE')
         AND (
           has_table_privilege(c.oid, 'SELECT')
           OR (
             EXISTS (
               SELECT 1 FROM pg_catalog.pg_attribute a
               WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
             )
             AND NOT EXISTS (
               SELECT 1 FROM pg_catalog.pg_attribute a
               WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                 AND NOT has_column_privilege(c.oid, a.attnum, 'SELECT')
             )
           )
         )`,
      [options.schemas ?? ["public"]],
    );
  });
  const allowed = new Set(
    accessible.rows.map((row) =>
      JSON.stringify([row.table_schema, row.table_name]),
    ),
  );
  return tables
    .filter((entry) => allowed.has(JSON.stringify([entry.schema, entry.table])))
    .map((entry) => entry.name);
}

/**
 * Reads one page of a table. Returns `undefined` if the table does not exist.
 * The table and sort column are only used if they exist in the database.
 *
 * @param client the database client.
 * @param table the name of the table.
 * @param options pagination, sorting and access options.
 */
export async function getTablePage(
  client: DbClient,
  table: string,
  options: DbTablePageOptions,
): Promise<DbTablePage | undefined> {
  const entry = (await listQualifiedTables(client, options)).find(
    (candidate) => candidate.name === table,
  );
  if (!entry) return undefined;
  const { schema, table: tableName } = entry;

  const columnResult = await client.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2
     ORDER BY ordinal_position`,
    [schema, tableName],
  );
  const columns = columnResult.rows.map((row) => row.column_name);

  const quotedTable = `${quoteIdentifier(schema)}.${quoteIdentifier(tableName)}`;
  const sortDirection = options.sortOrder === "desc" ? "DESC" : "ASC";
  const sortColumn =
    options.sortBy && columns.includes(options.sortBy)
      ? `${quoteIdentifier(options.sortBy)} ${sortDirection}`
      : undefined;
  const offset = (options.page - 1) * options.itemsPerPage;

  const { rowResult, countResult } = await client.transaction(async (tx) => {
    await options.impersonate?.(tx);
    try {
      let orderBy = sortColumn;
      if (!orderBy) {
        const { rows } = await tx.query<{ allowed: boolean }>(
          "SELECT has_table_privilege($1::text, 'SELECT') AS allowed",
          [quotedTable],
        );
        if (!rows[0]) throw new Error("Missing table privilege result");
        // Reading ctid requires table-level SELECT, not just individual column grants.
        if (rows[0].allowed) orderBy = "ctid";
      }
      const orderClause = orderBy ? ` ORDER BY ${orderBy}` : "";
      const rowResult = await tx.query<Record<string, unknown>>(
        `SELECT * FROM ${quotedTable}${orderClause} LIMIT $1 OFFSET $2`,
        [options.itemsPerPage, offset],
      );
      const countResult = await tx.query<{ total: string | number | bigint }>(
        `SELECT count(*) AS total FROM ${quotedTable}`,
      );
      return { rowResult, countResult };
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "42501"
      ) {
        throw new DbTablePermissionError(error);
      }
      throw error;
    }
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
