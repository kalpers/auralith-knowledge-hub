CREATE TABLE "embed_sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"host" text NOT NULL,
	"subdomains" boolean NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "embed_sites_host_unique" UNIQUE("organization_id","host"),
	CONSTRAINT "embed_sites_host_check" CHECK ("embed_sites"."host" = lower("embed_sites"."host") and length("embed_sites"."host") > 0)
);
--> statement-breakpoint
ALTER TABLE "embed_sites" ADD CONSTRAINT "embed_sites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "embed_sites" ADD CONSTRAINT "embed_sites_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;