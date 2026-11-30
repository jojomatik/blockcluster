import {
  createError,
  defineEventHandler,
  readValidatedBody,
  sendNoContent,
} from "h3";
import { z } from "zod";
import { serverRoles } from "#shared/components/auth";
import { servers, updateSocketAccess } from "../../../backend";
import { setServerRoles } from "../../../db/auth_store";
import { requireAdmin, toDbContext } from "../../../utils/auth";
import { getUserId, toHttpError } from "../../../utils/users_api";

const serverRolesBodySchema = z.object({
  roles: z.record(z.string(), z.enum(serverRoles)),
});

export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event);
  const id = await getUserId(event);
  const { roles } = await readValidatedBody(event, serverRolesBodySchema.parse);
  const unknown = Object.keys(roles).filter(
    (name) => !servers.some((server) => server.name === name),
  );
  if (unknown.length > 0)
    throw createError({
      statusCode: 400,
      statusMessage: `Unknown servers: ${unknown.join(", ")}`,
    });
  try {
    await setServerRoles(toDbContext(admin), id, roles);
  } catch (error) {
    throw toHttpError(error);
  }
  await updateSocketAccess();
  return sendNoContent(event, 204);
});
