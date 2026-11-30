import { createHash, randomBytes } from "node:crypto";
import {
  createError,
  deleteCookie,
  getCookie,
  getRequestProtocol,
  setCookie,
  type H3Event,
} from "h3";
import {
  hasServerRole,
  type AuthUser,
  type ServerRole,
} from "#shared/components/auth";
import {
  createSession,
  deleteSession,
  resolveSession,
  type DbContext,
} from "../db/auth_store";

export const SESSION_COOKIE = "blockcluster_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function toDbContext(user: Pick<AuthUser, "id" | "role">): DbContext {
  return { userId: user.id, role: user.role };
}

/**
 * Extracts a cookie value from a raw `Cookie` header.
 */
export function parseCookieHeader(
  header: string | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Resolves the user of a session token, or `null` if the token is unknown or expired.
 */
export async function resolveToken(
  token: string | undefined,
): Promise<AuthUser | null> {
  if (!token) return null;
  return resolveSession(hashToken(token));
}

/**
 * Creates a session for the user and sets the session cookie.
 */
export async function startSession(
  event: H3Event,
  user: Pick<AuthUser, "id" | "role">,
): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await createSession(
    toDbContext(user),
    hashToken(token),
    new Date(Date.now() + SESSION_TTL_MS),
  );
  setCookie(event, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: getRequestProtocol(event, { xForwardedProto: true }) === "https",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

/**
 * Destroys the session of the request and clears the cookie.
 */
export async function endSession(event: H3Event): Promise<void> {
  const token = getCookie(event, SESSION_COOKIE);
  if (token) await deleteSession(hashToken(token));
  deleteCookie(event, SESSION_COOKIE, { path: "/" });
}

/**
 * Returns the signed in user of the request, if any.
 */
export async function getRequestUser(
  event: H3Event,
): Promise<AuthUser | null> {
  if (event.context.authUser !== undefined)
    return event.context.authUser as AuthUser | null;
  const user = await resolveToken(getCookie(event, SESSION_COOKIE));
  event.context.authUser = user;
  return user;
}

export async function requireUser(event: H3Event): Promise<AuthUser> {
  const user = await getRequestUser(event);
  if (!user)
    throw createError({
      statusCode: 401,
      statusMessage: "Authentication required",
    });
  return user;
}

export async function requireAdmin(event: H3Event): Promise<AuthUser> {
  const user = await requireUser(event);
  if (user.role !== "admin")
    throw createError({ statusCode: 403, statusMessage: "Forbidden" });
  return user;
}

/**
 * Requires at least `role` on the server. Users without any access to the server get a 404 to not reveal that it exists.
 */
export async function requireServerRole(
  event: H3Event,
  serverName: string,
  role: ServerRole,
): Promise<AuthUser> {
  const user = await requireUser(event);
  if (!hasServerRole(user, serverName, "viewer"))
    throw createError({ statusCode: 404, statusMessage: "Server not found" });
  if (!hasServerRole(user, serverName, role))
    throw createError({ statusCode: 403, statusMessage: "Forbidden" });
  return user;
}
