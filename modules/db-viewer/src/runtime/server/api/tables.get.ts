import { defineEventHandler } from "h3";
import { listTables } from "../utils/query";
import { getAdapter, getViewerConfig, requireViewer } from "../utils/viewer";

export default defineEventHandler(async (event) => {
  const user = await requireViewer(event);
  const { schemas, restrictedTables } = getViewerConfig(event);
  const adapter = getAdapter();
  const impersonate = adapter.impersonate?.bind(adapter);
  return listTables(adapter.getClient(), {
    schemas,
    restrictedTables,
    hideRestricted: !user.isAdmin,
    impersonate:
      !user.isAdmin && impersonate
        ? (tx) => impersonate(tx, user.id)
        : undefined,
  });
});
