import { defineEventHandler } from "h3";
import { findServerWithRole } from "../../../utils/api";
import { getConsoleMessages } from "../../../db/console_store";

export default defineEventHandler(async (event) => {
  const server = await findServerWithRole(event, "viewer");

  return getConsoleMessages(server.name);
});
