import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.@-]+$/, { error: "Invalid username" });

export const passwordSchema = z.string().min(8).max(256);
