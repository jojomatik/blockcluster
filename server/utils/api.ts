import { createError, getValidatedRouterParams, type H3Event } from "h3";
import { useRuntimeConfig } from "nitropack/runtime";
import { z } from "zod";
import { servers } from "../backend";
import type { ServerRole } from "#shared/components/auth";
import type Server from "../components/server";
import { requireAdmin, requireServerRole } from "./auth";

/**
 * Throws a 404 unless the database viewer is enabled and a 403 unless the user is an admin.
 *
 * @param event the current request event.
 */
export async function requireDbViewer(event: H3Event): Promise<void> {
  if (!useRuntimeConfig(event).public.dbViewer) {
    throw createError({ statusCode: 404, statusMessage: "Not found" });
  }
  await requireAdmin(event);
}

const serverNameParamsSchema = z.object({ name: z.string().min(1) });

/**
 * Returns the server named by the `name` route parameter.
 *
 * @param event the current request event.
 */
export async function findServer(event: H3Event): Promise<Server> {
  const { name } = await getValidatedRouterParams(
    event,
    serverNameParamsSchema.parse,
    { decode: true },
  );
  const server = servers.find((entry) => entry.name === name);
  if (!server) {
    throw createError({
      statusCode: 404,
      statusMessage: "Server not found",
    });
  }
  return server;
}

/**
 * Returns the server named by the `name` route parameter if the signed in user has at least the given role on it.
 *
 * @param event the current request event.
 * @param role the minimum role required.
 */
export async function findServerWithRole(
  event: H3Event,
  role: ServerRole,
): Promise<Server> {
  const server = await findServer(event);
  await requireServerRole(event, server.name, role);
  return server;
}
