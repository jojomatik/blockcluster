import { defineEventHandler } from "h3";
import Server from "../../../components/server";
import { findServerWithRole } from "../../../utils/api";

export default defineEventHandler(async (event) => {
  const server = await findServerWithRole(event, "viewer");

  await server.update();
  return Server.strip([server])[0];
});
