import { defineEventHandler } from "h3";
import { listDbTables } from "../../../db/config_store";
import { requireDbViewer } from "../../../utils/api";

export default defineEventHandler(async (event) => {
  await requireDbViewer(event);
  return listDbTables();
});
