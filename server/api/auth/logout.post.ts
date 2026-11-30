import { defineEventHandler, sendNoContent } from "h3";
import { updateSocketAccess } from "../../backend";
import { endSession } from "../../utils/auth";

export default defineEventHandler(async (event) => {
  await endSession(event);
  await updateSocketAccess();
  return sendNoContent(event, 204);
});
