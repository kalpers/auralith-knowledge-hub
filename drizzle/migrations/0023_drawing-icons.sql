CREATE TABLE "drawing_icon_packs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"source_note" text NOT NULL,
	"retired_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_icon_packs_name_check" CHECK (char_length("drawing_icon_packs"."name") between 1 and 100),
	CONSTRAINT "drawing_icon_packs_source_note_check" CHECK (char_length("drawing_icon_packs"."source_note") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "drawing_icons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pack_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"tree" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_icons_name_check" CHECK (char_length("drawing_icons"."name") between 1 and 100),
	CONSTRAINT "drawing_icons_category_check" CHECK (char_length("drawing_icons"."category") <= 100)
);
--> statement-breakpoint
ALTER TABLE "drawing_icon_packs" ADD CONSTRAINT "drawing_icon_packs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_icon_packs" ADD CONSTRAINT "drawing_icon_packs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_icons" ADD CONSTRAINT "drawing_icons_pack_id_drawing_icon_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."drawing_icon_packs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drawing_icons" ADD CONSTRAINT "drawing_icons_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "drawing_icon_packs_name_unique" ON "drawing_icon_packs" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "drawing_icons_name_unique" ON "drawing_icons" USING btree ("pack_id",lower("category"),lower("name"));--> statement-breakpoint
CREATE INDEX "drawing_icons_organization_index" ON "drawing_icons" USING btree ("organization_id");