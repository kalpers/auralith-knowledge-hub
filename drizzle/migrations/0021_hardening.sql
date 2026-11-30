ALTER TABLE "organizations" ADD COLUMN "trash_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_events_actor_time_index" ON "audit_events" USING btree ("organization_id","actor_user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "audit_events_event_time_index" ON "audit_events" USING btree ("organization_id","event","occurred_at");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_trash_days_check" CHECK ("organizations"."trash_days" between 30 and 365);