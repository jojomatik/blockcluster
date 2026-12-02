/**
 * The global roles of a user. Admins can do everything, users only what their server roles allow.
 */
export const globalRoles = ["admin", "user"] as const;
export type GlobalRole = (typeof globalRoles)[number];

/**
 * The roles a user can have for a single server, ordered from least to most privileged.
 *
 * - `viewer` can only view the server.
 * - `operator` can additionally start, stop, restart and pause the server and use the console.
 * - `manager` can additionally change settings.
 */
export const serverRoles = ["viewer", "operator", "manager"] as const;
export type ServerRole = (typeof serverRoles)[number];

/**
 * The currently signed in user as exposed to clients.
 */
export interface AuthUser {
  id: string;
  username: string;
  role: GlobalRole;
  serverRoles: Record<string, ServerRole>;
}

export function isGlobalRole(value: unknown): value is GlobalRole {
  return globalRoles.includes(value as GlobalRole);
}

export function isServerRole(value: unknown): value is ServerRole {
  return serverRoles.includes(value as ServerRole);
}

/**
 * Returns the effective role of the user for a server. Admins implicitly have the highest role everywhere.
 */
export function getEffectiveServerRole(
  user: Pick<AuthUser, "role" | "serverRoles">,
  serverName: string,
): ServerRole | null {
  if (user.role === "admin") return "manager";
  return Object.hasOwn(user.serverRoles, serverName)
    ? (user.serverRoles[serverName] ?? null)
    : null;
}

/**
 * Whether the user has at least the required role for a server. Higher roles imply lower ones.
 */
export function hasServerRole(
  user: Pick<AuthUser, "role" | "serverRoles">,
  serverName: string,
  required: ServerRole,
): boolean {
  const effective = getEffectiveServerRole(user, serverName);
  if (!effective) return false;
  return serverRoles.indexOf(effective) >= serverRoles.indexOf(required);
}
