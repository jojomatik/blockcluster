import { createError, getValidatedRouterParams, type H3Event } from "h3";
import { z } from "zod";
import { AuthStoreError } from "../db/auth_store";

const userParamsSchema = z.object({ id: z.string().min(1) });

export async function getUserId(event: H3Event): Promise<string> {
  const { id } = await getValidatedRouterParams(event, userParamsSchema.parse);
  return id;
}

/**
 * Translates store errors into HTTP errors.
 */
export function toHttpError(error: unknown): unknown {
  if (error instanceof AuthStoreError) {
    switch (error.code) {
      case "not_found":
        return createError({ statusCode: 404, statusMessage: error.message });
      case "last_admin":
        return createError({ statusCode: 409, statusMessage: error.message });
    }
  }
  return error;
}
