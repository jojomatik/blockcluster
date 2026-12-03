DROP POLICY "server_select" ON "public"."server";
--> statement-breakpoint
ALTER TABLE "public"."server" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."server_role" ADD COLUMN "server_id" uuid;
--> statement-breakpoint
UPDATE "public"."server_role" SET "server_id" = "server"."id" FROM "public"."server" WHERE "server"."server_name" = "server_role"."server_name";
--> statement-breakpoint
DELETE FROM "public"."server_role" WHERE "server_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "public"."server_role" ALTER COLUMN "server_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."server_role" DROP CONSTRAINT "server_role_user_id_server_name_pk";
--> statement-breakpoint
ALTER TABLE "public"."server_role" DROP COLUMN "server_name";
--> statement-breakpoint
ALTER TABLE "public"."server" DROP CONSTRAINT "server_configs_pkey";
--> statement-breakpoint
ALTER TABLE "public"."server" ADD PRIMARY KEY ("id");
--> statement-breakpoint
ALTER TABLE "public"."server" ADD CONSTRAINT "server_server_name_unique" UNIQUE ("server_name");
--> statement-breakpoint
ALTER TABLE "public"."server_role" ADD CONSTRAINT "server_role_user_id_server_id_pk" PRIMARY KEY ("user_id", "server_id");
--> statement-breakpoint
ALTER TABLE "public"."server_role" ADD CONSTRAINT "server_role_server_id_server_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."server"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE POLICY "server_select" ON "public"."server" AS PERMISSIVE FOR SELECT TO "blockcluster_app" USING (auth.is_admin() OR EXISTS (
        SELECT 1 FROM "server_role"
        WHERE "server_role"."server_id" = "server"."id"
          AND "server_role"."user_id" = auth.uid()
      ));
