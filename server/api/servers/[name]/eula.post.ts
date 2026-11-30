import { defineEventHandler, sendNoContent } from "h3";
import { findServerWithRole } from "../../../utils/api";

export default defineEventHandler(async (event) => {
  const server = await findServerWithRole(event, "manager");

  await server.acceptEula();
  return sendNoContent(event, 202);
});
