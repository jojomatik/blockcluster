import type { H3Event } from "h3";

/** Anything that can run a query, e.g. a database client or a transaction. */
export interface DbQueryable {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<{ rows: T[] }>;
}

/** The minimal database client interface the viewer needs. PGlite satisfies it. */
export interface DbClient extends DbQueryable {
  transaction<T>(callback: (tx: DbQueryable) => Promise<T>): Promise<T>;
}

export interface DbViewerUser {
  id: string;
  /** Admins see all tables and may impersonate other users. */
  isAdmin: boolean;
}

export interface DbImpersonationUser {
  /** The user id passed to `impersonate`. */
  id: string;
  /** The text shown to admins when choosing a user. */
  label: string;
}

/**
 * The host application's glue to the viewer. Provide it as the default export of the file configured in the
 * module's `adapter` option.
 */
export interface DbViewerAdapter {
  /** Returns the database client to read from. */
  getClient(): DbClient;
  /** Resolves the current user. Throw an H3 error (e.g. 401) to deny access. */
  authorize(event: H3Event): Promise<DbViewerUser>;
  /**
   * Makes the rest of the transaction read as the given user, e.g. by switching to an unprivileged role so row level
   * security applies. Without it, impersonation is not available and non-admins read without row level security.
   */
  impersonate?(tx: DbQueryable, userId: string): Promise<void>;
  /** Lists the users admins can impersonate. Only called for admins. */
  listImpersonationUsers?(event: H3Event): Promise<DbImpersonationUser[]>;
}

export interface DbTablePage {
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
}
