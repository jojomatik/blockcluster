import { defineEventHandler } from "h3";
import { listUsers } from "../../db/auth_store";
import { requireAdmin, toDbContext } from "../../utils/auth";

export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event);
  return listUsers(toDbContext(admin));
});
