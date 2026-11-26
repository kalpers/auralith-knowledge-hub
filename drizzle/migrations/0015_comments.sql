CREATE TABLE "comment_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"started_on" text,
	"anchor_version" integer,
	"anchor_block" integer,
	"anchor_from" integer,
	"anchor_to" integer,
	"draft_quote" text,
	"published_quote" text,
	"marked_version" integer,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_threads_kind_check" CHECK ("comment_threads"."kind" in ('page', 'inline')),
	CONSTRAINT "comment_threads_started_check" CHECK (case when "comment_threads"."kind" = 'page' then "comment_threads"."started_on" is null else "comment_threads"."started_on" in ('draft', 'version') end),
	CONSTRAINT "comment_threads_anchor_check" CHECK (num_nonnulls("comment_threads"."anchor_version", "comment_threads"."anchor_block", "comment_threads"."anchor_from", "comment_threads"."anchor_to") = case when "comment_threads"."started_on" = 'version' then 4 else 0 end),
	CONSTRAINT "comment_threads_range_check" CHECK ("comment_threads"."anchor_from" >= 0 and "comment_threads"."anchor_to" > "comment_threads"."anchor_from" and "comment_threads"."anchor_block" >= 0),
	CONSTRAINT "comment_threads_resolved_check" CHECK (("comment_threads"."resolved_at" is null) = ("comment_threads"."resolved_by_user_id" is null) and ("comment_threads"."resolved_at" is null or "comment_threads"."kind" = 'inline')),
	CONSTRAINT "comment_threads_quote_check" CHECK (("comment_threads"."draft_quote" is null or "comment_threads"."kind" = 'inline') and ("comment_threads"."published_quote" is null or "comment_threads"."kind" = 'inline'))
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" jsonb,
	"schema_version" integer NOT NULL,
	"edited_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"deleted_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comments_deleted_check" CHECK (("comments"."deleted_at" is null) = ("comments"."deleted_by_user_id" is null) and ("comments"."deleted_at" is null) = ("comments"."body" is not null))
);
--> statement-breakpoint
CREATE TABLE "reactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"comment_id" uuid,
	"user_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reactions_unique" UNIQUE NULLS NOT DISTINCT("page_id","comment_id","user_id","emoji"),
	CONSTRAINT "reactions_emoji_check" CHECK (length("reactions"."emoji") between 1 and 32)
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_check";--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_versions_check";--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "email_reply" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "email_comment" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "comment_id" uuid;--> statement-breakpoint
ALTER TABLE "comment_threads" ADD CONSTRAINT "comment_threads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_threads" ADD CONSTRAINT "comment_threads_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_threads" ADD CONSTRAINT "comment_threads_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_threads" ADD CONSTRAINT "comment_threads_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_thread_id_comment_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."comment_threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reactions" ADD CONSTRAINT "reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_threads_page_index" ON "comment_threads" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "comments_thread_index" ON "comments" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "comments_page_index" ON "comments" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "comments_author_index" ON "comments" USING btree ("author_user_id");--> statement-breakpoint
CREATE INDEX "reactions_comment_index" ON "reactions" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "reactions_user_index" ON "reactions" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notifications_comment_index" ON "notifications" USING btree ("comment_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_comment_check" CHECK (case when "notifications"."kind" in ('reply', 'comment') then "notifications"."comment_id" is not null when "notifications"."kind" = 'mention' then true else "notifications"."comment_id" is null end);--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('mention', 'task', 'share', 'published', 'access_requested', 'restriction_removed', 'reply', 'comment'));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_versions_check" CHECK (num_nonnulls("notifications"."first_version", "notifications"."last_version") = case when "notifications"."kind" in ('task', 'published') or ("notifications"."kind" = 'mention' and "notifications"."comment_id" is null) then 2 else 0 end);