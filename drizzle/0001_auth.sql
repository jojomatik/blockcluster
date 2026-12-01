CREATE TABLE "server_roles" (
	"user_id" text NOT NULL,
	"server_name" text NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "server_roles_user_id_server_name_pk" PRIMARY KEY("user_id","server_name")
);
--> statement-breakpoint
ALTER TABLE "server_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "server_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "server_roles" ADD CONSTRAINT "server_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_lower_idx" ON "users" USING btree (lower("username"));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_check" CHECK ("role" IN ('admin', 'user'));--> statement-breakpoint
ALTER TABLE "server_roles" ADD CONSTRAINT "server_roles_role_check" CHECK ("role" IN ('viewer', 'operator', 'manager'));--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blockcluster_app') THEN
    CREATE ROLE "blockcluster_app" NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "auth";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "auth"."uid"() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '') $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "auth"."is_admin"() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM "users" WHERE "id" = "auth"."uid"() AND "role" = 'admin') $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA "auth" TO "blockcluster_app";
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "auth"."uid"(), "auth"."is_admin"() TO "blockcluster_app";
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "users", "sessions", "server_roles" TO "blockcluster_app";
--> statement-breakpoint
GRANT SELECT ON "server_configs" TO "blockcluster_app";
--> statement-breakpoint
CREATE POLICY "server_configs_select" ON "server_configs" AS PERMISSIVE FOR SELECT TO "blockcluster_app" USING (auth.is_admin() OR EXISTS (
        SELECT 1 FROM "server_roles"
        WHERE "server_roles"."server_name" = "server_configs"."server_name"
          AND "server_roles"."user_id" = auth.uid()
      ));--> statement-breakpoint
CREATE POLICY "server_roles_select" ON "server_roles" AS PERMISSIVE FOR SELECT TO "blockcluster_app" USING ("server_roles"."user_id" = auth.uid() OR auth.is_admin());--> statement-breakpoint
CREATE POLICY "server_roles_admin_write" ON "server_roles" AS PERMISSIVE FOR ALL TO "blockcluster_app" USING (auth.is_admin()) WITH CHECK (auth.is_admin());--> statement-breakpoint
CREATE POLICY "sessions_owner_or_admin" ON "sessions" AS PERMISSIVE FOR ALL TO "blockcluster_app" USING ("sessions"."user_id" = auth.uid() OR auth.is_admin()) WITH CHECK ("sessions"."user_id" = auth.uid() OR auth.is_admin());--> statement-breakpoint
CREATE POLICY "users_select" ON "users" AS PERMISSIVE FOR SELECT TO "blockcluster_app" USING ("users"."id" = auth.uid() OR auth.is_admin());--> statement-breakpoint
CREATE POLICY "users_admin_write" ON "users" AS PERMISSIVE FOR ALL TO "blockcluster_app" USING (auth.is_admin()) WITH CHECK (auth.is_admin());