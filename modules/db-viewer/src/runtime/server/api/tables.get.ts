import { defineEventHandler } from "h3";
import { listTables } from "../utils/query";
import { getAdapter, getViewerConfig, requireViewer } from "../utils/viewer";

export default defineEventHandler(async (event) => {
  const user = await requireViewer(event);
  const { schemas, restrictedTables } = getViewerConfig(event);
  return listTables(getAdapter().getClient(), {
    schemas,
    restrictedTables,
    hideRestricted: !user.isAdmin,
  });
});
