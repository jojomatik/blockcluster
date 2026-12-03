import {
  createError,
  defineEventHandler,
  getValidatedQuery,
  getValidatedRouterParams,
} from "h3";
import { z } from "zod";
import { DbTablePermissionError, getTablePage } from "../utils/query";
import { getAdapter, getViewerConfig, requireViewer } from "../utils/viewer";

const paramsSchema = z.object({ table: z.string().min(1) });

export default defineEventHandler(async (event) => {
  const user = await requireViewer(event);
  const { schemas, restrictedTables, maxItemsPerPage, defaultItemsPerPage } =
    getViewerConfig(event);
  const adapter = getAdapter();
  const { table } = await getValidatedRouterParams(event, paramsSchema.parse, {
    decode: true,
  });
  const { impersonate, ...options } = await getValidatedQuery(
    event,
    z.object({
      page: z.coerce.number().int().min(1).default(1),
      itemsPerPage: z.coerce
        .number()
        .int()
        .min(1)
        .max(maxItemsPerPage)
        .default(defaultItemsPerPage),
      sortBy: z.string().optional(),
      sortOrder: z.enum(["asc", "desc"]).optional(),
      impersonate: z.string().min(1).optional(),
    }).parse,
  );
  // Non-admins always read as themselves, so row level security applies if the adapter supports it.
  const userId = user.isAdmin ? impersonate : user.id;
  const impersonateAs = adapter.impersonate?.bind(adapter);
  let page;
  try {
    page = await getTablePage(adapter.getClient(), table, {
      ...options,
      schemas,
      restrictedTables,
      hideRestricted: !user.isAdmin,
      impersonate:
        userId && impersonateAs ? (tx) => impersonateAs(tx, userId) : undefined,
    });
  } catch (error) {
    if (error instanceof DbTablePermissionError) {
      throw createError({ statusCode: 403, statusMessage: "Forbidden" });
    }
    throw error;
  }
  if (!page) {
    throw createError({ statusCode: 404, statusMessage: "Table not found" });
  }
  return page;
});
