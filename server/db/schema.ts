import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const serverConfigs = pgTable("server_configs", {
  serverName: text("server_name").primaryKey(),
  creationPort: integer("creation_port"),
  missingSince: timestamp("missing_since", { withTimezone: true }),
  flags: jsonb("flags").$type<string[]>().notNull().default([]),
  autostart: boolean("autostart").notNull().default(false),
  pauseOnIdleEnable: boolean("pause_on_idle_enable").notNull().default(false),
  pauseOnIdleTimeout: doublePrecision("pause_on_idle_timeout")
    .notNull()
    .default(300),
  javaPath: text("java_path"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const legacyConfigImportState = pgTable("legacy_config_import_state", {
  id: integer("id").primaryKey(),
  completed: boolean("completed").notNull().default(false),
});

export const legacyConfigCleanup = pgTable("legacy_config_cleanup", {
  filePath: text("file_path").primaryKey(),
});

export type ServerConfigRow = typeof serverConfigs.$inferSelect;
