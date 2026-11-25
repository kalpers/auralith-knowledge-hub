CREATE TABLE "removed_page_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"published_by_user_id" uuid NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"removed_by_user_id" uuid NOT NULL,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	CONSTRAINT "removed_page_versions_number_unique" UNIQUE("page_id","number"),
	CONSTRAINT "removed_page_versions_number_check" CHECK ("removed_page_versions"."number" > 0),
	CONSTRAINT "removed_page_versions_reason_check" CHECK ("removed_page_versions"."reason" in ('personal-data', 'credential', 'confidential', 'legal', 'other'))
);
--> statement-breakpoint
ALTER TABLE "file_versions" ADD COLUMN "added_in" text;--> statement-breakpoint
ALTER TABLE "page_versions" ADD COLUMN "restored_from" integer;--> statement-breakpoint
ALTER TABLE "removed_page_versions" ADD CONSTRAINT "removed_page_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removed_page_versions" ADD CONSTRAINT "removed_page_versions_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removed_page_versions" ADD CONSTRAINT "removed_page_versions_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "removed_page_versions" ADD CONSTRAINT "removed_page_versions_removed_by_user_id_users_id_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_versions" ADD CONSTRAINT "file_versions_added_check" CHECK ("file_versions"."added_in" in ('list', 'editor'));--> statement-breakpoint
ALTER TABLE "page_versions" ADD CONSTRAINT "page_versions_restored_check" CHECK ("page_versions"."restored_from" > 0 and "page_versions"."restored_from" < "page_versions"."number");