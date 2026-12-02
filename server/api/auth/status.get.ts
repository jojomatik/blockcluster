import { defineEventHandler } from "h3";
import { countUsers } from "../../db/auth_store";
import { getRequestUser } from "../../utils/auth";

export default defineEventHandler(async (event) => ({
  setupRequired: (await countUsers()) === 0,
  user: await getRequestUser(event),
}));
