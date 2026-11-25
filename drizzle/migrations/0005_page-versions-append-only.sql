-- Deletion is allowed only while a page is being purged (2.13), which sets this for its transaction.
CREATE FUNCTION "refuse_page_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('scribehall.purging_page', true) = OLD.page_id::text THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'page_versions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "page_versions_append_only_row" BEFORE UPDATE OR DELETE ON "page_versions"
FOR EACH ROW EXECUTE FUNCTION "refuse_page_version_change"();
--> statement-breakpoint
CREATE TRIGGER "page_versions_append_only_truncate" BEFORE TRUNCATE ON "page_versions"
FOR EACH STATEMENT EXECUTE FUNCTION "refuse_page_version_change"();
