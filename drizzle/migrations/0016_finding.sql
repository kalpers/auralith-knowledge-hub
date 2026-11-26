CREATE TABLE "favorites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"page_id" uuid,
	"space_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "favorites_unique" UNIQUE NULLS NOT DISTINCT("user_id","page_id","space_id"),
	CONSTRAINT "favorites_target_check" CHECK (num_nonnulls("favorites"."page_id", "favorites"."space_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "labels_name_unique" UNIQUE("organization_id","name"),
	CONSTRAINT "labels_name_check" CHECK (length("labels"."name") between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "page_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_labels_unique" UNIQUE("page_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "recent_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"page_id" uuid,
	"space_id" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recent_items_unique" UNIQUE NULLS NOT DISTINCT("user_id","page_id","space_id"),
	CONSTRAINT "recent_items_target_check" CHECK (num_nonnulls("recent_items"."page_id", "recent_items"."space_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "search_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"page_id" uuid NOT NULL,
	"comment_id" uuid,
	"file_id" uuid,
	"title" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"label_text" text DEFAULT '' NOT NULL,
	"named_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"author_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"vector" "tsvector" NOT NULL,
	CONSTRAINT "search_entries_item_unique" UNIQUE NULLS NOT DISTINCT("kind","page_id","comment_id","file_id"),
	CONSTRAINT "search_entries_kind_check" CHECK ("search_entries"."kind" in ('page', 'comment', 'file')),
	CONSTRAINT "search_entries_target_check" CHECK (case "search_entries"."kind" when 'page' then num_nonnulls("search_entries"."comment_id", "search_entries"."file_id") = 0 when 'comment' then "search_entries"."comment_id" is not null and "search_entries"."file_id" is null else "search_entries"."file_id" is not null and "search_entries"."comment_id" is null end)
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "search_language" text DEFAULT 'english' NOT NULL;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "labels" ADD CONSTRAINT "labels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_labels" ADD CONSTRAINT "page_labels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_labels" ADD CONSTRAINT "page_labels_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_labels" ADD CONSTRAINT "page_labels_label_id_labels_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."labels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_labels" ADD CONSTRAINT "page_labels_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_items" ADD CONSTRAINT "recent_items_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_items" ADD CONSTRAINT "recent_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_items" ADD CONSTRAINT "recent_items_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recent_items" ADD CONSTRAINT "recent_items_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_entries" ADD CONSTRAINT "search_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_entries" ADD CONSTRAINT "search_entries_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_entries" ADD CONSTRAINT "search_entries_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_entries" ADD CONSTRAINT "search_entries_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "favorites_user_index" ON "favorites" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "favorites_page_index" ON "favorites" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "favorites_space_index" ON "favorites" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "page_labels_label_index" ON "page_labels" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "recent_items_user_index" ON "recent_items" USING btree ("user_id","opened_at");--> statement-breakpoint
CREATE INDEX "recent_items_page_index" ON "recent_items" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "recent_items_space_index" ON "recent_items" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "search_entries_vector_index" ON "search_entries" USING gin ("vector");--> statement-breakpoint
CREATE INDEX "search_entries_page_index" ON "search_entries" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "search_entries_comment_index" ON "search_entries" USING btree ("comment_id");--> statement-breakpoint
CREATE INDEX "search_entries_file_index" ON "search_entries" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "search_entries_named_index" ON "search_entries" USING gin ("named_user_ids");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_search_language_check" CHECK ("organizations"."search_language" in ('english', 'simple'));