import {
  createError,
  defineEventHandler,
  readValidatedBody,
  sendNoContent,
} from "h3";
import { z } from "zod";
import { globalRoles } from "#shared/components/auth";
import { setUserPassword, updateUserRole } from "../../db/auth_store";
import { updateSocketAccess } from "../../backend";
import { requireAdmin, toDbContext } from "../../utils/auth";
import { passwordSchema } from "../../utils/credentials";
import { hashPassword } from "../../utils/password";
import { getUserId, toHttpError } from "../../utils/users_api";

const patchUserBodySchema = z
  .object({
    role: z.enum(globalRoles).optional(),
    password: passwordSchema.optional(),
  })
  .refine((body) => body.role !== undefined || body.password !== undefined, {
    error: "Nothing to update",
  });

export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event);
  const id = await getUserId(event);
  const { role, password } = await readValidatedBody(
    event,
    patchUserBodySchema.parse,
  );
  if (role !== undefined && id === admin.id && role !== admin.role)
    throw createError({
      statusCode: 409,
      statusMessage: "You cannot change your own role",
    });
  try {
    if (role !== undefined) await updateUserRole(toDbContext(admin), id, role);
    if (password !== undefined)
      await setUserPassword(
        toDbContext(admin),
        id,
        await hashPassword(password),
      );
  } catch (error) {
    throw toHttpError(error);
  }
  await updateSocketAccess();
  return sendNoContent(event, 204);
});
