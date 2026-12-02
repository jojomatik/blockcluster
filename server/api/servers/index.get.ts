import { defineEventHandler } from "h3";
import { hasServerRole } from "#shared/components/auth";
import { requireUser } from "../../utils/auth";
import { servers } from "../../backend";
import Server from "../../components/server";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  const visible = servers.filter((server) =>
    hasServerRole(user, server.name, "viewer"),
  );
  await Promise.all(visible.map((server) => server.updateStatus()));
  return Server.strip(visible);
});
