ALTER TABLE "public"."sessions" SET SCHEMA "auth";
--> statement-breakpoint
ALTER TABLE "public"."users" SET SCHEMA "auth";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "auth"."is_admin"() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
  AS $$ SELECT EXISTS (SELECT 1 FROM "auth"."users" WHERE "id" = "auth"."uid"() AND "role" = 'admin') $$;
