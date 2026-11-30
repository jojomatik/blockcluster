import { createError, defineEventHandler } from "h3";
import { findServerWithRole } from "../../../utils/api";

export default defineEventHandler(async (event) => {
  const server = await findServerWithRole(event, "viewer");
  try {
    return await server.getUpdates();
  } catch {
    throw createError({
      statusCode: 502,
      statusMessage: "Could not check for updates",
      message: "Could not check for updates",
    });
  }
});
