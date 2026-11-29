import path from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

const migrationDirectoryPath = path.resolve(process.cwd(), "drizzle");

export async function runMigrations(
  client: PGlite,
  migrationsFolder = migrationDirectoryPath,
): Promise<void> {
  const db = drizzle(client);
  await migrate(db, { migrationsFolder });
}
