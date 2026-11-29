CREATE TABLE IF NOT EXISTS "legacy_config_import_state" (
  "id" integer PRIMARY KEY NOT NULL,
  "completed" boolean DEFAULT false NOT NULL
);

INSERT INTO "legacy_config_import_state" ("id", "completed")
VALUES (1, false)
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "legacy_config_cleanup" (
  "file_path" text PRIMARY KEY NOT NULL
);
