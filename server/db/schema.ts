import {
  boolean,
  bigint,
  bigserial,
  doublePrecision,
  integer,
  index,
  jsonb,
  pgPolicy,
  pgRole,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * The unprivileged role the authenticated request transactions switch to, so that row level security applies.
 * Created by the migration.
 */
export const appRole = pgRole("blockcluster_app").existing();

export const authSchema = pgSchema("auth");

const uid = sql`auth.uid()`;
const isAdmin = sql`auth.is_admin()`;

export const serverConfigs = pgTable(
  "server_configs",
  {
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
  },
  (table) => [
    pgPolicy("server_configs_select", {
      for: "select",
      to: appRole,
      using: sql`${isAdmin} OR EXISTS (
        SELECT 1 FROM ${serverRoles}
        WHERE ${serverRoles.serverName} = ${table.serverName}
          AND ${serverRoles.userId} = ${uid}
      )`,
    }),
  ],
);

export const legacyConfigImportState = pgTable("legacy_config_import_state", {
  id: integer("id").primaryKey(),
  completed: boolean("completed").notNull().default(false),
});

export const legacyConfigCleanup = pgTable("legacy_config_cleanup", {
  filePath: text("file_path").primaryKey(),
});

export const consoleMessages = pgTable(
  "console_messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serverName: text("server_name").notNull(),
    uuid: text("uuid").notNull(),
    timestamp: bigint("timestamp", { mode: "number" }).notNull(),
    type: integer("type").notNull(),
    text: text("text").notNull(),
  },
  (table) => [
    index("console_messages_server_id_idx").on(table.serverName, table.id),
  ],
).enableRLS();

export const users = authSchema.table(
  "users",
  {
    id: text("id").primaryKey(),
    username: text("username").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").$type<"admin" | "user">().notNull().default("user"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("users_username_lower_idx").on(sql`lower(${table.username})`),
    pgPolicy("users_select", {
      for: "select",
      to: appRole,
      using: sql`${table.id} = ${uid} OR ${isAdmin}`,
    }),
    pgPolicy("users_admin_write", {
      for: "all",
      to: appRole,
      using: isAdmin,
      withCheck: isAdmin,
    }),
  ],
);

export const sessions = authSchema.table(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    pgPolicy("sessions_owner_or_admin", {
      for: "all",
      to: appRole,
      using: sql`${table.userId} = ${uid} OR ${isAdmin}`,
      withCheck: sql`${table.userId} = ${uid} OR ${isAdmin}`,
    }),
  ],
);

export const serverRoles = pgTable(
  "server_roles",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    serverName: text("server_name").notNull(),
    role: text("role").$type<"viewer" | "operator" | "manager">().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.serverName] }),
    pgPolicy("server_roles_select", {
      for: "select",
      to: appRole,
      using: sql`${table.userId} = ${uid} OR ${isAdmin}`,
    }),
    pgPolicy("server_roles_admin_write", {
      for: "all",
      to: appRole,
      using: isAdmin,
      withCheck: isAdmin,
    }),
  ],
);

export type ServerConfigRow = typeof serverConfigs.$inferSelect;
export type UserRow = typeof users.$inferSelect;
