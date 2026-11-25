-- Tells the collaboration process, at commit, that who may edit something may have changed (Phase 5,
-- D8). The notice holds nothing. PostgreSQL sends one per transaction.
CREATE FUNCTION "notify_live_access"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('scribehall_access', '');
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "users_live_access" AFTER UPDATE OF "status" OR DELETE ON "users"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "user_sessions_live_access" AFTER UPDATE OF "ended_at", "expires_at" OR DELETE ON "user_sessions"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "organizations_live_access" AFTER UPDATE OF "require_two_step" ON "organizations"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "two_step_credentials_live_access" AFTER INSERT OR UPDATE OF "confirmed_at" OR DELETE ON "two_step_credentials"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "sbu_memberships_live_access" AFTER INSERT OR UPDATE OR DELETE ON "sbu_memberships"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "groups_live_access" AFTER UPDATE OR DELETE ON "groups"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "group_memberships_live_access" AFTER INSERT OR UPDATE OR DELETE ON "group_memberships"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "spaces_live_access" AFTER UPDATE OF "status", "sbu_id", "owner_user_id" OR DELETE ON "spaces"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "space_grants_live_access" AFTER INSERT OR UPDATE OR DELETE ON "space_grants"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "pages_live_access" AFTER UPDATE OF "space_id", "parent_id", "trashed_at" OR DELETE ON "pages"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "page_restrictions_live_access" AFTER INSERT OR UPDATE OR DELETE ON "page_restrictions"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "page_restriction_members_live_access" AFTER INSERT OR UPDATE OR DELETE ON "page_restriction_members"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
--> statement-breakpoint
CREATE TRIGGER "page_drafts_live_access" AFTER UPDATE OF "generation" OR DELETE ON "page_drafts"
FOR EACH STATEMENT EXECUTE FUNCTION "notify_live_access"();
