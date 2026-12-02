import {
  createError,
  defineEventHandler,
  getValidatedQuery,
  getValidatedRouterParams,
} from "h3";
import { z } from "zod";
import { getDbTablePage } from "../../../db/config_store";
import { requireDbViewer } from "../../../utils/api";

const paramsSchema = z.object({ table: z.string().min(1) });
const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  itemsPerPage: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).optional(),
});

export default defineEventHandler(async (event) => {
  await requireDbViewer(event);
  const { table } = await getValidatedRouterParams(event, paramsSchema.parse, {
    decode: true,
  });
  const query = await getValidatedQuery(event, querySchema.parse);
  const page = await getDbTablePage(table, query);
  if (!page) {
    throw createError({ statusCode: 404, statusMessage: "Table not found" });
  }
  return page;
});
