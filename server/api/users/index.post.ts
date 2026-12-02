import { randomUUID } from "node:crypto";
import {
  createError,
  defineEventHandler,
  readValidatedBody,
  setResponseStatus,
} from "h3";
import { z } from "zod";
import { globalRoles } from "#shared/components/auth";
import { AuthStoreError, createUser } from "../../db/auth_store";
import { requireAdmin, toDbContext } from "../../utils/auth";
import { passwordSchema, usernameSchema } from "../../utils/credentials";
import { hashPassword } from "../../utils/password";

const createUserBodySchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  role: z.enum(globalRoles).default("user"),
});

export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event);
  const { username, password, role } = await readValidatedBody(
    event,
    createUserBodySchema.parse,
  );
  const id = randomUUID();
  try {
    await createUser(toDbContext(admin), {
      id,
      username,
      role,
      passwordHash: await hashPassword(password),
    });
  } catch (error) {
    if (error instanceof AuthStoreError && error.code === "username_taken")
      throw createError({
        statusCode: 409,
        statusMessage: "Username is already taken",
      });
    throw error;
  }
  setResponseStatus(event, 201);
  return { id, username, role, serverRoles: {} };
});
