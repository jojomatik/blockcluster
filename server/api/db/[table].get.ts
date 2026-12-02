import {
  createError,
  defineEventHandler,
  getValidatedQuery,
  getValidatedRouterParams,
} from "h3";
import { z } from "zod";
import { getDbTablePage } from "../../db/config_store";
import { requireDbViewer } from "../../utils/api";

const paramsSchema = z.object({ table: z.string().min(1) });
const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  itemsPerPage: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
  impersonate: z.string().min(1).optional(),
});

export default defineEventHandler(async (event) => {
  const user = await requireDbViewer(event);
  const isAdmin = user.role === "admin";
  const { table } = await getValidatedRouterParams(event, paramsSchema.parse, {
    decode: true,
  });
  const query = await getValidatedQuery(event, querySchema.parse);
  const { impersonate, ...options } = query;
  // Non-admins always read with row level security applied as themselves.
  const page = await getDbTablePage(table, {
    ...options,
    impersonateUserId: isAdmin ? impersonate : user.id,
    hideRestricted: !isAdmin,
  });
  if (!page) {
    throw createError({ statusCode: 404, statusMessage: "Table not found" });
  }
  return page;
});
