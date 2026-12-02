import { defineEventHandler } from "h3";
import { findServerWithRole } from "../../../utils/api";

export default defineEventHandler(async (event) => {
  const server = await findServerWithRole(event, "viewer");

  return server.getRecentMessages();
});
