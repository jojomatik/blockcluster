import type { DbViewerAdapter } from "../../modules/db-viewer/src/runtime/server/types";
import { listUsers } from "./auth_store";
import { requireClient } from "./config_store";
import { requireAdmin, requireUser, toDbContext } from "../utils/auth";

/** Connects the database viewer module to the configuration database and the app's authentication. */
export default {
  getClient: requireClient,
  async authorize(event) {
    const user = await requireUser(event);
    return { id: user.id, isAdmin: user.role === "admin" };
  },
  async impersonate(tx, userId) {
    await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [
      userId,
    ]);
    await tx.query(`SET LOCAL ROLE blockcluster_app`);
  },
  async listImpersonationUsers(event) {
    const admin = await requireAdmin(event);
    return (await listUsers(toDbContext(admin))).map((user) => ({
      title: `${user.username} (${user.role})`,
      value: user.id,
    }));
  },
} satisfies DbViewerAdapter;
