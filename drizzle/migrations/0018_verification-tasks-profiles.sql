CREATE TABLE "page_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"task_id" text NOT NULL,
	"assignee_user_id" uuid,
	"due" date,
	"checked" boolean NOT NULL,
	"text" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	CONSTRAINT "page_tasks_task_unique" UNIQUE("page_id","task_id"),
	CONSTRAINT "page_tasks_text_check" CHECK (char_length("page_tasks"."text") <= 300)
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_check";--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "email_verification_due" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "verification_status" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "verified_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "verification_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "valid_until" date;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "outdated_reason" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "reminded_for" date;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_key" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_kind" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "photo_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page_tasks" ADD CONSTRAINT "page_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_tasks" ADD CONSTRAINT "page_tasks_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_tasks" ADD CONSTRAINT "page_tasks_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_tasks_assignee_index" ON "page_tasks" USING btree ("assignee_user_id","checked");--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pages_valid_until_index" ON "pages" USING btree ("valid_until") WHERE "pages"."verification_status" = 'verified';--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('mention', 'task', 'share', 'published', 'access_requested', 'restriction_removed', 'reply', 'comment', 'verification_due'));--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_verification_check" CHECK (case when "pages"."verification_status" = 'verified' then "pages"."valid_until" is not null and "pages"."outdated_reason" is null when "pages"."verification_status" = 'outdated' then "pages"."valid_until" is null when "pages"."verification_status" is null then num_nonnulls("pages"."valid_until", "pages"."outdated_reason") = 0 else false end);--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_verifier_check" CHECK (("pages"."verification_status" is null) = ("pages"."verified_by_user_id" is null) and ("pages"."verification_status" is null) = ("pages"."verification_changed_at" is null));--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_outdated_reason_check" CHECK ("pages"."outdated_reason" is null or char_length("pages"."outdated_reason") between 1 and 300);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_title_check" CHECK ("users"."title" is null or char_length("users"."title") between 1 and 100);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_photo_check" CHECK (("users"."photo_key" is null) = ("users"."photo_kind" is null) and ("users"."photo_key" is null) = ("users"."photo_changed_at" is null) and ("users"."photo_kind" is null or "users"."photo_kind" in ('image/png', 'image/jpeg', 'image/webp')));