import { randomUUID } from "node:crypto";
import { createError, defineEventHandler, readValidatedBody } from "h3";
import { z } from "zod";
import {
  AuthStoreError,
  createFirstAdmin,
  findUserByUsername,
} from "../../db/auth_store";
import { startSession } from "../../utils/auth";
import { passwordSchema, usernameSchema } from "../../utils/credentials";
import { hashPassword } from "../../utils/password";

const setupBodySchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
});

/**
 * Creates the first admin and signs them in. Only possible while no user exists.
 */
export default defineEventHandler(async (event) => {
  const { username, password } = await readValidatedBody(
    event,
    setupBodySchema.parse,
  );
  const id = randomUUID();
  try {
    await createFirstAdmin(id, username, await hashPassword(password));
  } catch (error) {
    if (error instanceof AuthStoreError && error.code === "setup_completed")
      throw createError({
        statusCode: 409,
        statusMessage: "Setup is already complete",
      });
    throw error;
  }
  const user = await findUserByUsername(username);
  if (!user) throw createError({ statusCode: 500 });
  await startSession(event, user);
  return { id: user.id, username: user.username, role: user.role };
});
