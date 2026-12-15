CREATE TABLE "console_messages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"server_name" text NOT NULL,
	"uuid" text NOT NULL,
	"timestamp" bigint NOT NULL,
	"type" integer NOT NULL,
	"text" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "console_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "console_messages_server_id_idx" ON "console_messages" USING btree ("server_name","id");