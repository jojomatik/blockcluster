import {
  createError,
  defineEventHandler,
  getRequestHeader,
  getRequestHost,
  getRequestURL,
} from "h3";
import { countUsers } from "../db/auth_store";
import { getRequestUser } from "../utils/auth";

/**
 * API routes that can be used without a session.
 */
const publicRoutes = new Set([
  "/api/version",
  "/api/auth/status",
  "/api/auth/setup",
  "/api/auth/login",
]);

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Denies all API requests by default. Requests without a valid session are rejected, as is everything but the setup
 * endpoints while no user exists. State changing requests must come from the same origin.
 */
function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") end--;
  return path.slice(0, end);
}

export default defineEventHandler(async (event) => {
  const { pathname } = getRequestURL(event);
  if (!pathname.startsWith("/api/")) return;

  const origin = getRequestHeader(event, "origin");
  if (!safeMethods.has(event.method) && origin) {
    let originHost: string | undefined;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = undefined;
    }
    if (originHost !== getRequestHost(event, { xForwardedHost: true }))
      throw createError({
        statusCode: 403,
        statusMessage: "Cross-origin request denied",
      });
  }

  if (publicRoutes.has(trimTrailingSlashes(pathname))) return;

  if (!(await getRequestUser(event))) {
    const setupRequired = (await countUsers()) === 0;
    throw createError({
      statusCode: 401,
      statusMessage: setupRequired
        ? "Setup required"
        : "Authentication required",
      data: { setupRequired },
    });
  }
});
