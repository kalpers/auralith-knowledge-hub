CREATE TABLE "notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"auto_watch" boolean DEFAULT true NOT NULL,
	"email_mention" boolean DEFAULT true NOT NULL,
	"email_task" boolean DEFAULT true NOT NULL,
	"email_share" boolean DEFAULT true NOT NULL,
	"email_published" boolean DEFAULT false NOT NULL,
	"email_access_requested" boolean DEFAULT true NOT NULL,
	"email_restriction_removed" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_user_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"page_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"access_request_id" uuid,
	"first_version" integer,
	"last_version" integer,
	"note" text,
	"source_event_id" uuid,
	"read_at" timestamp with time zone,
	"email_due_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_source_unique" UNIQUE("user_id","source_event_id"),
	CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('mention', 'task', 'share', 'published', 'access_requested', 'restriction_removed')),
	CONSTRAINT "notifications_request_check" CHECK (("notifications"."kind" = 'access_requested') = ("notifications"."access_request_id" is not null)),
	CONSTRAINT "notifications_versions_check" CHECK (num_nonnulls("notifications"."first_version", "notifications"."last_version") = case when "notifications"."kind" in ('mention', 'task', 'published') then 2 else 0 end),
	CONSTRAINT "notifications_note_check" CHECK ("notifications"."note" is null or "notifications"."kind" = 'share')
);
--> statement-breakpoint
CREATE TABLE "watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"page_id" uuid,
	"space_id" uuid,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watches_unique" UNIQUE NULLS NOT DISTINCT("user_id","page_id","space_id"),
	CONSTRAINT "watches_target_check" CHECK (num_nonnulls("watches"."page_id", "watches"."space_id") = 1),
	CONSTRAINT "watches_state_check" CHECK ("watches"."state" in ('watching', 'muted')),
	CONSTRAINT "watches_space_check" CHECK ("watches"."space_id" is null or "watches"."state" = 'watching')
);
--> statement-breakpoint
ALTER TABLE "access_requests" ADD COLUMN "asked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_access_request_id_access_requests_id_fk" FOREIGN KEY ("access_request_id") REFERENCES "public"."access_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watches" ADD CONSTRAINT "watches_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watches" ADD CONSTRAINT "watches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watches" ADD CONSTRAINT "watches_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watches" ADD CONSTRAINT "watches_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_published_unique" ON "notifications" USING btree ("user_id","page_id","actor_user_id") WHERE "notifications"."kind" = 'published' and "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "notifications_user_index" ON "notifications" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "notifications_page_index" ON "notifications" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "notifications_request_index" ON "notifications" USING btree ("access_request_id");--> statement-breakpoint
CREATE INDEX "notifications_updated_index" ON "notifications" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "watches_page_index" ON "watches" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "watches_space_index" ON "watches" USING btree ("space_id");--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_asked_by_user_id_users_id_fk" FOREIGN KEY ("asked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_requests_asked_index" ON "access_requests" USING btree ("asked_by_user_id");--> statement-breakpoint
ALTER TABLE "access_requests" ADD CONSTRAINT "access_requests_asked_check" CHECK ("access_requests"."asked_by_user_id" <> "access_requests"."requester_user_id");