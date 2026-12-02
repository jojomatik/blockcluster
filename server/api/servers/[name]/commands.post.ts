import { defineEventHandler, readValidatedBody, sendNoContent } from "h3";
import { z } from "zod";
import { findServerWithRole } from "../../../utils/api";

const commandBodySchema = z.object({ command: z.string() });

export default defineEventHandler(async (event) => {
  const server = await findServerWithRole(event, "operator");
  const { command } = await readValidatedBody(event, commandBodySchema.parse);
  void server.executeCommand(command).catch(console.error);
  return sendNoContent(event, 202);
});
