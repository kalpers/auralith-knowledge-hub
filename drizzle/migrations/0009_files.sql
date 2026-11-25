CREATE TABLE "file_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"stored_object_id" uuid NOT NULL,
	"visible_to_readers" boolean NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "file_versions_number_unique" UNIQUE("file_id","number"),
	CONSTRAINT "file_versions_number_check" CHECK ("file_versions"."number" > 0)
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"name" text NOT NULL,
	"name_key" text NOT NULL,
	"newest_version" integer DEFAULT 1 NOT NULL,
	"trashed_at" timestamp with time zone,
	"trashed_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_name_check" CHECK (length("files"."name") > 0 and length("files"."name_key") > 0),
	CONSTRAINT "files_trashed_check" CHECK (("files"."trashed_at" is null) = ("files"."trashed_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "stored_objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"size" bigint,
	"kind" text,
	"checksum" text,
	"width" integer,
	"height" integer,
	"scan" text DEFAULT 'none' NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stored_objects_key_unique" UNIQUE("key"),
	CONSTRAINT "stored_objects_complete_check" CHECK (num_nonnulls("stored_objects"."size", "stored_objects"."kind", "stored_objects"."checksum") in (0, 3)),
	CONSTRAINT "stored_objects_size_check" CHECK ("stored_objects"."size" >= 0),
	CONSTRAINT "stored_objects_scan_check" CHECK ("stored_objects"."scan" in ('none', 'clean'))
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "max_file_megabytes" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "file_versions" ADD CONSTRAINT "file_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_versions" ADD CONSTRAINT "file_versions_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_versions" ADD CONSTRAINT "file_versions_stored_object_id_stored_objects_id_fk" FOREIGN KEY ("stored_object_id") REFERENCES "public"."stored_objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_versions" ADD CONSTRAINT "file_versions_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_trashed_by_user_id_users_id_fk" FOREIGN KEY ("trashed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_objects" ADD CONSTRAINT "stored_objects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_objects" ADD CONSTRAINT "stored_objects_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_versions_object_index" ON "file_versions" USING btree ("stored_object_id");--> statement-breakpoint
CREATE UNIQUE INDEX "files_name_unique" ON "files" USING btree ("page_id","name_key") WHERE "files"."trashed_at" is null;--> statement-breakpoint
CREATE INDEX "files_page_index" ON "files" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "files_trash_index" ON "files" USING btree ("trashed_at");--> statement-breakpoint
CREATE INDEX "stored_objects_created_index" ON "stored_objects" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_max_file_check" CHECK ("organizations"."max_file_megabytes" between 1 and 500);