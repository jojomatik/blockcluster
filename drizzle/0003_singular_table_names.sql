ALTER TABLE "public"."server_configs" RENAME TO "server";
--> statement-breakpoint
ALTER TABLE "public"."server_roles" RENAME TO "server_role";
--> statement-breakpoint
ALTER TABLE "auth"."sessions" RENAME TO "session";
--> statement-breakpoint
ALTER TABLE "auth"."users" RENAME TO "user";
--> statement-breakpoint
ALTER POLICY "server_configs_select" ON "public"."server" RENAME TO "server_select";
--> statement-breakpoint
ALTER POLICY "server_roles_select" ON "public"."server_role" RENAME TO "server_role_select";
--> statement-breakpoint
ALTER POLICY "server_roles_admin_write" ON "public"."server_role" RENAME TO "server_role_admin_write";
--> statement-breakpoint
ALTER POLICY "sessions_owner_or_admin" ON "auth"."session" RENAME TO "session_owner_or_admin";
--> statement-breakpoint
ALTER POLICY "users_select" ON "auth"."user" RENAME TO "user_select";
--> statement-breakpoint
ALTER POLICY "users_admin_write" ON "auth"."user" RENAME TO "user_admin_write";
--> statement-breakpoint
ALTER TABLE "public"."server_role" RENAME CONSTRAINT "server_roles_user_id_server_name_pk" TO "server_role_user_id_server_name_pk";
--> statement-breakpoint
ALTER TABLE "public"."server_role" RENAME CONSTRAINT "server_roles_user_id_users_id_fk" TO "server_role_user_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "auth"."session" RENAME CONSTRAINT "sessions_user_id_users_id_fk" TO "session_user_id_user_id_fk";
--> statement-breakpoint
ALTER INDEX "auth"."sessions_user_id_idx" RENAME TO "session_user_id_idx";
--> statement-breakpoint
ALTER INDEX "auth"."users_username_lower_idx" RENAME TO "user_username_lower_idx";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "auth"."is_admin"() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM "auth"."user" WHERE "id" = "auth"."uid"() AND "role" = 'admin') $$;
