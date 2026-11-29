import fs from "node:fs";
import path from "node:path";

type Journal = {
  entries: Array<{ tag: string }>;
};

const drizzleDir = path.resolve(process.cwd(), "drizzle");
const journalPath = path.resolve(drizzleDir, "meta/_journal.json");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!fs.existsSync(journalPath)) fail("Missing drizzle migration journal.");

const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as Journal;
const expectedFiles = journal.entries.map(({ tag }) => `${tag}.sql`);

for (const migrationFile of expectedFiles) {
  const filePath = path.resolve(drizzleDir, migrationFile);
  if (!fs.existsSync(filePath)) {
    fail(`Missing migration file referenced in journal: ${migrationFile}`);
  }
}

const journalSet = new Set(expectedFiles);
const sqlFiles = fs
  .readdirSync(drizzleDir)
  .filter((entry) => /^\d+_.*\.sql$/.test(entry))
  .sort();

for (const sqlFile of sqlFiles) {
  if (!journalSet.has(sqlFile)) {
    fail(`Migration SQL file is not referenced by journal: ${sqlFile}`);
  }
}

console.log(
  `Drizzle migration journal is in sync (${expectedFiles.length} migrations).`,
);
