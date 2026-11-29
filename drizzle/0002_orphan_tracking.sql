ALTER TABLE "server_configs"
ADD COLUMN IF NOT EXISTS "missing_since" timestamp with time zone;
