import { defineEventHandler } from "h3";
import { getAdapter, requireViewer } from "../utils/viewer";

/** Tells the page whether the current user can impersonate others and whom. */
export default defineEventHandler(async (event) => {
  const user = await requireViewer(event);
  const adapter = getAdapter();
  const enabled = user.isAdmin && !!adapter.impersonate;
  const users = enabled
    ? ((await adapter.listImpersonationUsers?.(event)) ?? [])
    : [];
  return { enabled, users };
});
