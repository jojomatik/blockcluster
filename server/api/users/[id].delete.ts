import { createError, defineEventHandler, sendNoContent } from "h3";
import { deleteUser } from "../../db/auth_store";
import { updateSocketAccess } from "../../backend";
import { requireAdmin, toDbContext } from "../../utils/auth";
import { getUserId, toHttpError } from "../../utils/users_api";

export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event);
  const id = await getUserId(event);
  if (id === admin.id)
    throw createError({
      statusCode: 409,
      statusMessage: "You cannot delete your own account",
    });
  try {
    await deleteUser(toDbContext(admin), id);
  } catch (error) {
    throw toHttpError(error);
  }
  await updateSocketAccess();
  return sendNoContent(event, 204);
});
