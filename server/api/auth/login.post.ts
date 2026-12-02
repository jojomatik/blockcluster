import {
  createError,
  defineEventHandler,
  getRequestIP,
  readValidatedBody,
} from "h3";
import { z } from "zod";
import { findUserByUsername } from "../../db/auth_store";
import { startSession } from "../../utils/auth";
import { hashPassword, verifyPassword } from "../../utils/password";
import { FailureRateLimiter } from "../../utils/rate_limit";

const loginBodySchema = z.object({
  username: z.string().min(1).max(256),
  password: z.string().min(1).max(256),
});

const ipLimiter = new FailureRateLimiter(20, 15 * 60 * 1000);
const usernameLimiter = new FailureRateLimiter(10, 15 * 60 * 1000);

// Verified for unknown users so that response times do not reveal whether a username exists.
const dummyHash = hashPassword("blockcluster-dummy-password");

export default defineEventHandler(async (event) => {
  const { username, password } = await readValidatedBody(
    event,
    loginBodySchema.parse,
  );
  const ip = getRequestIP(event) ?? "unknown";
  const usernameKey = username.toLowerCase();
  if (ipLimiter.isLimited(ip) || usernameLimiter.isLimited(usernameKey))
    throw createError({
      statusCode: 429,
      statusMessage: "Too many failed login attempts",
    });

  const user = await findUserByUsername(username);
  const valid = await verifyPassword(
    password,
    user ? user.passwordHash : await dummyHash,
  );
  if (!user || !valid) {
    ipLimiter.fail(ip);
    usernameLimiter.fail(usernameKey);
    throw createError({
      statusCode: 401,
      statusMessage: "Invalid username or password",
    });
  }

  usernameLimiter.reset(usernameKey);
  await startSession(event, user);
  return { id: user.id, username: user.username, role: user.role };
});
