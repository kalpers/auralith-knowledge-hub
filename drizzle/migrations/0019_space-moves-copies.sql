CREATE TABLE "space_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"space_id" uuid NOT NULL,
	"from_sbu_id" uuid,
	"to_sbu_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"closed_by_user_id" uuid,
	"closed_at" timestamp with time zone,
	"copy_space_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "space_requests_kind_check" CHECK ("space_requests"."kind" in ('move', 'copy')),
	CONSTRAINT "space_requests_status_check" CHECK ("space_requests"."status" in ('waiting-target', 'waiting-organization', 'done', 'declined', 'cancelled') and ("space_requests"."kind" = 'move' or "space_requests"."status" <> 'waiting-organization')),
	CONSTRAINT "space_requests_name_check" CHECK (char_length(trim("space_requests"."name")) between 1 and 100),
	CONSTRAINT "space_requests_move_check" CHECK ("space_requests"."kind" = 'copy' or ("space_requests"."from_sbu_id" is not null and "space_requests"."from_sbu_id" <> "space_requests"."to_sbu_id")),
	CONSTRAINT "space_requests_approved_check" CHECK (("space_requests"."approved_by_user_id" is null) = ("space_requests"."approved_at" is null)),
	CONSTRAINT "space_requests_closed_check" CHECK (("space_requests"."status" in ('done', 'declined', 'cancelled')) = ("space_requests"."closed_at" is not null) and ("space_requests"."closed_at" is null) = ("space_requests"."closed_by_user_id" is null)),
	CONSTRAINT "space_requests_copy_check" CHECK ("space_requests"."copy_space_id" is null or ("space_requests"."kind" = 'copy' and "space_requests"."status" = 'done'))
);
--> statement-breakpoint
ALTER TABLE "spaces" DROP CONSTRAINT "spaces_status_check";--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "archived_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletion_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletion_requested_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_from_sbu_id_sbus_id_fk" FOREIGN KEY ("from_sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_to_sbu_id_sbus_id_fk" FOREIGN KEY ("to_sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_requests" ADD CONSTRAINT "space_requests_copy_space_id_spaces_id_fk" FOREIGN KEY ("copy_space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "space_requests_open_move_unique" ON "space_requests" USING btree ("space_id") WHERE "space_requests"."kind" = 'move' and "space_requests"."status" in ('waiting-target', 'waiting-organization');--> statement-breakpoint
CREATE INDEX "space_requests_space_index" ON "space_requests" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "space_requests_to_sbu_index" ON "space_requests" USING btree ("to_sbu_id","status");--> statement-breakpoint
CREATE INDEX "space_requests_from_sbu_index" ON "space_requests" USING btree ("from_sbu_id","status");--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_deletion_requested_by_user_id_users_id_fk" FOREIGN KEY ("deletion_requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_archived_check" CHECK (("spaces"."status" <> 'active' or "spaces"."archived_at" is null) and ("spaces"."archived_at" is not null or "spaces"."archived_by_user_id" is null));--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_deletion_check" CHECK (("spaces"."status" = 'deleting') = ("spaces"."deletion_requested_at" is not null) and ("spaces"."deletion_requested_at" is null) = ("spaces"."deletion_requested_by_user_id" is null));--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_status_check" CHECK ("spaces"."status" in ('active', 'archived', 'deleting'));