import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { AuthUser, GlobalRole, ServerRole } from "#shared/components/auth";
import { requireDatabase } from "./config_store";
import { serverConfigs, serverRoles, sessions, users } from "./schema";

/**
 * The identity row level security policies are evaluated for.
 */
export interface DbContext {
  userId: string;
  role: GlobalRole;
}

export type AuthStoreErrorCode =
  "last_admin" | "username_taken" | "not_found" | "setup_completed";

export class AuthStoreError extends Error {
  constructor(
    readonly code: AuthStoreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AuthStoreError";
  }
}

export interface ManagedUser extends AuthUser {
  createdAt: Date;
}

type Database = ReturnType<typeof requireDatabase>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Runs `callback` in a transaction restricted by row level security to what the given identity may access.
 *
 * The connection of the embedded database is a superuser, which bypasses row level security. The transaction therefore
 * switches to the unprivileged `blockcluster_app` role. Bootstrap, login and session lookups, where the identity is not
 * known yet, use the privileged connection directly.
 */
export function withContext<T>(
  context: DbContext,
  callback: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  return requireDatabase().transaction(async (transaction) => {
    await transaction.execute(
      sql`select set_config('request.jwt.claim.sub', ${context.userId}, true)`,
    );
    await transaction.execute(sql`set local role blockcluster_app`);
    return callback(transaction);
  });
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  while (current && typeof current === "object") {
    if ((current as { code?: unknown }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function loadServerRoles(
  transaction: Pick<Transaction, "select">,
  userIds: string[],
): Promise<Map<string, Record<string, ServerRole>>> {
  const result = new Map<string, Record<string, ServerRole>>();
  if (userIds.length === 0) return result;
  const rows = await transaction
    .select({
      userId: serverRoles.userId,
      serverName: serverConfigs.serverName,
      role: serverRoles.role,
    })
    .from(serverRoles)
    .innerJoin(serverConfigs, eq(serverConfigs.id, serverRoles.serverId))
    .where(inArray(serverRoles.userId, userIds));
  for (const row of rows) {
    const roles = result.get(row.userId) ?? {};
    roles[row.serverName] = row.role;
    result.set(row.userId, roles);
  }
  return result;
}

export async function countUsers(): Promise<number> {
  const [row] = await requireDatabase()
    .select({ count: sql<number>`count(*)::int` })
    .from(users);
  return row?.count ?? 0;
}

/**
 * Creates the first admin. Succeeds only while no user exists, even for concurrent calls.
 */
export async function createFirstAdmin(
  id: string,
  username: string,
  passwordHash: string,
): Promise<void> {
  await requireDatabase().transaction(async (transaction) => {
    await transaction.execute(sql`lock table auth."user" in exclusive mode`);
    const [row] = await transaction
      .select({ count: sql<number>`count(*)::int` })
      .from(users);
    if ((row?.count ?? 0) > 0)
      throw new AuthStoreError("setup_completed", "Setup is already complete");
    await transaction
      .insert(users)
      .values({ id, username, passwordHash, role: "admin" });
  });
}

/**
 * Finds a user by name (case-insensitive) for login. Uses the privileged connection.
 */
export async function findUserByUsername(username: string) {
  const [row] = await requireDatabase()
    .select()
    .from(users)
    .where(sql`lower(${users.username}) = lower(${username})`)
    .limit(1);
  return row;
}

export async function createSession(
  context: DbContext,
  tokenHash: string,
  expiresAt: Date,
): Promise<void> {
  await withContext(context, (transaction) =>
    transaction
      .insert(sessions)
      .values({ tokenHash, userId: context.userId, expiresAt }),
  );
}

/**
 * Resolves the user of a valid session. Uses the privileged connection because the identity is not known yet.
 */
export async function resolveSession(
  tokenHash: string,
): Promise<AuthUser | null> {
  const db = requireDatabase();
  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      role: users.role,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.expiresAt, sql`now()`),
      ),
    )
    .limit(1);
  if (!row) return null;
  const roles = await loadServerRoles(db, [row.id]);
  return { ...row, serverRoles: roles.get(row.id) ?? {} };
}

export async function deleteSession(tokenHash: string): Promise<void> {
  await requireDatabase()
    .delete(sessions)
    .where(eq(sessions.tokenHash, tokenHash));
}

export async function deleteExpiredSessions(): Promise<void> {
  await requireDatabase()
    .delete(sessions)
    .where(lt(sessions.expiresAt, sql`now()`));
}

export async function listUsers(context: DbContext): Promise<ManagedUser[]> {
  return withContext(context, async (transaction) => {
    const rows = await transaction
      .select()
      .from(users)
      .orderBy(asc(users.username));
    const roles = await loadServerRoles(
      transaction,
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      role: row.role,
      createdAt: row.createdAt,
      serverRoles: roles.get(row.id) ?? {},
    }));
  });
}

export async function createUser(
  context: DbContext,
  user: {
    id: string;
    username: string;
    passwordHash: string;
    role: GlobalRole;
  },
): Promise<void> {
  try {
    await withContext(context, (transaction) =>
      transaction.insert(users).values(user),
    );
  } catch (error) {
    if (isUniqueViolation(error))
      throw new AuthStoreError("username_taken", "Username is already taken");
    throw error;
  }
}

async function countAdmins(transaction: Transaction): Promise<number> {
  const [row] = await transaction
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.role, "admin"));
  return row?.count ?? 0;
}

async function requireUser(transaction: Transaction, id: string) {
  const [row] = await transaction
    .select()
    .from(users)
    .where(eq(users.id, id))
    .limit(1);
  if (!row) throw new AuthStoreError("not_found", "User not found");
  return row;
}

/**
 * Changes the global role of a user. The last admin cannot be demoted.
 */
export async function updateUserRole(
  context: DbContext,
  id: string,
  role: GlobalRole,
): Promise<void> {
  await withContext(context, async (transaction) => {
    const user = await requireUser(transaction, id);
    if (user.role === "admin" && role !== "admin") {
      if ((await countAdmins(transaction)) <= 1)
        throw new AuthStoreError("last_admin", "Cannot demote the last admin");
    }
    await transaction
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, id));
  });
}

/**
 * Sets a new password hash and invalidates all sessions of the user.
 */
export async function setUserPassword(
  context: DbContext,
  id: string,
  passwordHash: string,
): Promise<void> {
  await withContext(context, async (transaction) => {
    await requireUser(transaction, id);
    await transaction
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, id));
    await transaction.delete(sessions).where(eq(sessions.userId, id));
  });
}

/**
 * Deletes a user together with their sessions and server roles. The last admin cannot be deleted.
 */
export async function deleteUser(
  context: DbContext,
  id: string,
): Promise<void> {
  await withContext(context, async (transaction) => {
    const user = await requireUser(transaction, id);
    if (user.role === "admin" && (await countAdmins(transaction)) <= 1)
      throw new AuthStoreError("last_admin", "Cannot delete the last admin");
    await transaction.delete(users).where(eq(users.id, id));
  });
}

/**
 * Replaces all server roles of a user.
 */
export async function setServerRoles(
  context: DbContext,
  userId: string,
  roles: Record<string, ServerRole>,
): Promise<void> {
  const names = Object.keys(roles);
  // Servers without a persisted config yet need a row to reference; the app role may not insert them.
  if (context.role === "admin" && names.length > 0)
    await requireDatabase()
      .insert(serverConfigs)
      .values(names.map((serverName) => ({ serverName })))
      .onConflictDoNothing({ target: serverConfigs.serverName });
  await withContext(context, async (transaction) => {
    await requireUser(transaction, userId);
    await transaction.delete(serverRoles).where(eq(serverRoles.userId, userId));
    const servers =
      names.length > 0
        ? await transaction
            .select({
              id: serverConfigs.id,
              serverName: serverConfigs.serverName,
            })
            .from(serverConfigs)
            .where(inArray(serverConfigs.serverName, names))
        : [];
    const idsByName = new Map(servers.map((row) => [row.serverName, row.id]));
    const values = names.map((serverName) => {
      const serverId = idsByName.get(serverName);
      if (!serverId)
        throw new AuthStoreError("not_found", `Unknown server: ${serverName}`);
      return { userId, serverId, role: roles[serverName]! };
    });
    if (values.length > 0) await transaction.insert(serverRoles).values(values);
  });
}

/**
 * Returns the server roles of a user, restricted by row level security to what the identity may see.
 */
export async function getServerRoles(
  context: DbContext,
  userId: string,
): Promise<Record<string, ServerRole>> {
  return withContext(context, async (transaction) => {
    const roles = await loadServerRoles(transaction, [userId]);
    return roles.get(userId) ?? {};
  });
}
