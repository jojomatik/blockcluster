import { defineEventHandler } from "h3";
import { listDbTables } from "../../db/config_store";
import { requireDbViewer } from "../../utils/api";

export default defineEventHandler(async (event) => {
  const user = await requireDbViewer(event);
  return listDbTables(user.role !== "admin");
});
