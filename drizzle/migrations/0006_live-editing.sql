CREATE TABLE "discarded_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"title" text NOT NULL,
	"content" jsonb,
	"state" "bytea",
	"state_version" integer NOT NULL,
	"schema_version" integer NOT NULL,
	"editor_user_ids" uuid[] NOT NULL,
	"discarded_by_user_id" uuid NOT NULL,
	"discarded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discarded_drafts_generation_unique" UNIQUE("page_id","generation")
);
--> statement-breakpoint
ALTER TABLE "page_drafts" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "page_drafts" ADD COLUMN "generation" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "page_drafts" ADD COLUMN "state" "bytea";--> statement-breakpoint
ALTER TABLE "page_drafts" ADD COLUMN "state_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discarded_drafts" ADD CONSTRAINT "discarded_drafts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discarded_drafts" ADD CONSTRAINT "discarded_drafts_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discarded_drafts" ADD CONSTRAINT "discarded_drafts_discarded_by_user_id_users_id_fk" FOREIGN KEY ("discarded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "discarded_drafts_discarded_index" ON "discarded_drafts" USING btree ("discarded_at");--> statement-breakpoint
ALTER TABLE "page_drafts" ADD CONSTRAINT "page_drafts_content_check" CHECK (num_nonnulls("page_drafts"."content", "page_drafts"."state") > 0);--> statement-breakpoint
ALTER TABLE "page_drafts" ADD CONSTRAINT "page_drafts_generation_check" CHECK ("page_drafts"."generation" > 0);