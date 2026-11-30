CREATE TABLE "server_roles" (
	"user_id" text NOT NULL,
	"server_name" text NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "server_roles_user_id_server_name_pk" PRIMARY KEY("user_id","server_name")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'user' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "server_roles" ADD CONSTRAINT "server_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_lower_idx" ON "users" USING btree (lower("username"));
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_check" CHECK ("role" IN ('admin', 'user'));
--> statement-breakpoint
ALTER TABLE "server_roles" ADD CONSTRAINT "server_roles_role_check" CHECK ("role" IN ('viewer', 'operator', 'manager'));
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'blockcluster_app') THEN
    CREATE ROLE "blockcluster_app" NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "users", "sessions", "server_roles" TO "blockcluster_app";
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "server_roles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "users_admin_all" ON "users" FOR ALL TO "blockcluster_app"
  USING (current_setting('blockcluster.role', true) = 'admin')
  WITH CHECK (current_setting('blockcluster.role', true) = 'admin');
--> statement-breakpoint
CREATE POLICY "users_self_select" ON "users" FOR SELECT TO "blockcluster_app"
  USING ("id" = current_setting('blockcluster.user_id', true));
--> statement-breakpoint
CREATE POLICY "sessions_owner_or_admin" ON "sessions" FOR ALL TO "blockcluster_app"
  USING ("user_id" = current_setting('blockcluster.user_id', true) OR current_setting('blockcluster.role', true) = 'admin')
  WITH CHECK ("user_id" = current_setting('blockcluster.user_id', true) OR current_setting('blockcluster.role', true) = 'admin');
--> statement-breakpoint
CREATE POLICY "server_roles_admin_all" ON "server_roles" FOR ALL TO "blockcluster_app"
  USING (current_setting('blockcluster.role', true) = 'admin')
  WITH CHECK (current_setting('blockcluster.role', true) = 'admin');
--> statement-breakpoint
CREATE POLICY "server_roles_self_select" ON "server_roles" FOR SELECT TO "blockcluster_app"
  USING ("user_id" = current_setting('blockcluster.user_id', true));
