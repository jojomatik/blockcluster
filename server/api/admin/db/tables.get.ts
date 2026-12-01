import { defineEventHandler } from "h3";
import { listDbTables } from "../../../db/config_store";
import { requireDbViewer } from "../../../utils/api";

export default defineEventHandler((event) => {
  requireDbViewer(event);
  return listDbTables();
});
