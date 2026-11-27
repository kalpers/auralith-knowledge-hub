CREATE TABLE "templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"sbu_id" uuid,
	"space_id" uuid,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"content" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "templates_scope_check" CHECK ("templates"."scope" in ('organization', 'sbu', 'space')),
	CONSTRAINT "templates_target_check" CHECK (case "templates"."scope" when 'organization' then num_nonnulls("templates"."sbu_id", "templates"."space_id") = 0 when 'sbu' then "templates"."sbu_id" is not null and "templates"."space_id" is null else "templates"."space_id" is not null and "templates"."sbu_id" is null end),
	CONSTRAINT "templates_name_check" CHECK (char_length("templates"."name") between 1 and 100),
	CONSTRAINT "templates_description_check" CHECK (char_length("templates"."description") <= 300)
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "hidden_starter_templates" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_sbu_id_sbus_id_fk" FOREIGN KEY ("sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "templates_name_unique" ON "templates" USING btree (coalesce("space_id", "sbu_id", "organization_id"),lower("name"));--> statement-breakpoint
CREATE INDEX "templates_sbu_index" ON "templates" USING btree ("sbu_id");--> statement-breakpoint
CREATE INDEX "templates_space_index" ON "templates" USING btree ("space_id");