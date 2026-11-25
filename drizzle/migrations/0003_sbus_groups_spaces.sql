CREATE TABLE "group_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_memberships_unique" UNIQUE("group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sbu_id" uuid,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "groups_name_check" CHECK (length(trim("groups"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "sbu_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sbu_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sbu_memberships_unique" UNIQUE("sbu_id","user_id"),
	CONSTRAINT "sbu_memberships_role_check" CHECK ("sbu_memberships"."role" in ('member', 'admin'))
);
--> statement-breakpoint
CREATE TABLE "sbus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sbus_name_check" CHECK (length(trim("sbus"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "space_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"space_id" uuid NOT NULL,
	"user_id" uuid,
	"group_id" uuid,
	"sbu_id" uuid,
	"everyone" boolean DEFAULT false NOT NULL,
	"permission" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "space_grants_unique" UNIQUE NULLS NOT DISTINCT("space_id","user_id","group_id","sbu_id","everyone","permission"),
	CONSTRAINT "space_grants_principal_check" CHECK (num_nonnulls("space_grants"."user_id", "space_grants"."group_id", "space_grants"."sbu_id") + "space_grants"."everyone"::int = 1),
	CONSTRAINT "space_grants_everyone_check" CHECK (not "space_grants"."everyone" or "space_grants"."permission" = 'space.view'),
	CONSTRAINT "space_grants_permission_check" CHECK ("space_grants"."permission" in ('space.view', 'space.comment', 'space.edit', 'space.delete', 'space.export', 'space.administer'))
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"type" text NOT NULL,
	"sbu_id" uuid,
	"owner_user_id" uuid,
	"name" text,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spaces_owner_unique" UNIQUE("owner_user_id"),
	CONSTRAINT "spaces_type_check" CHECK ("spaces"."type" in ('sbu', 'personal')),
	CONSTRAINT "spaces_status_check" CHECK ("spaces"."status" in ('active', 'archived')),
	CONSTRAINT "spaces_owner_check" CHECK (("spaces"."type" = 'sbu') = ("spaces"."sbu_id" is not null) and ("spaces"."type" = 'sbu') = ("spaces"."name" is not null) and ("spaces"."type" = 'personal') = ("spaces"."owner_user_id" is not null)),
	CONSTRAINT "spaces_name_check" CHECK ("spaces"."name" is null or length(trim("spaces"."name")) > 0)
);
--> statement-breakpoint
ALTER TABLE "account_notices" DROP CONSTRAINT "account_notices_kind_check";--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "sbu_id" uuid;--> statement-breakpoint
ALTER TABLE "group_memberships" ADD CONSTRAINT "group_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_memberships" ADD CONSTRAINT "group_memberships_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_memberships" ADD CONSTRAINT "group_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_sbu_id_sbus_id_fk" FOREIGN KEY ("sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sbu_memberships" ADD CONSTRAINT "sbu_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sbu_memberships" ADD CONSTRAINT "sbu_memberships_sbu_id_sbus_id_fk" FOREIGN KEY ("sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sbu_memberships" ADD CONSTRAINT "sbu_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sbus" ADD CONSTRAINT "sbus_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grants" ADD CONSTRAINT "space_grants_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grants" ADD CONSTRAINT "space_grants_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grants" ADD CONSTRAINT "space_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grants" ADD CONSTRAINT "space_grants_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_grants" ADD CONSTRAINT "space_grants_sbu_id_sbus_id_fk" FOREIGN KEY ("sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_sbu_id_sbus_id_fk" FOREIGN KEY ("sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_memberships_user_index" ON "group_memberships" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "groups_organization_name_unique" ON "groups" USING btree ("organization_id",lower("name")) WHERE "groups"."sbu_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "groups_sbu_name_unique" ON "groups" USING btree ("sbu_id",lower("name")) WHERE "groups"."sbu_id" is not null;--> statement-breakpoint
CREATE INDEX "sbu_memberships_user_index" ON "sbu_memberships" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sbus_name_unique" ON "sbus" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "space_grants_user_index" ON "space_grants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "space_grants_group_index" ON "space_grants" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "space_grants_sbu_index" ON "space_grants" USING btree ("sbu_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spaces_sbu_name_unique" ON "spaces" USING btree ("sbu_id",lower("name"));--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_sbu_id_sbus_id_fk" FOREIGN KEY ("sbu_id") REFERENCES "public"."sbus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_sbu_time_index" ON "audit_events" USING btree ("sbu_id","occurred_at");--> statement-breakpoint
ALTER TABLE "account_notices" ADD CONSTRAINT "account_notices_kind_check" CHECK ("account_notices"."kind" in ('reset_link_created', 'two_step_removed', 'email_changed', 'password_reset', 'admin_self_access'));