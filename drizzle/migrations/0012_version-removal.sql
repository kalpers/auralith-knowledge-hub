-- Deletion is allowed while a page is being purged (2.13), which sets this for its transaction, and
-- for a version that isn't current once its removal is recorded (5.5).
CREATE OR REPLACE FUNCTION "refuse_page_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('scribehall.purging_page', true) = OLD.page_id::text THEN
      RETURN OLD;
    END IF;
    IF EXISTS (
      SELECT 1 FROM "removed_page_versions" r WHERE r.page_id = OLD.page_id AND r.number = OLD.number
    ) AND EXISTS (
      SELECT 1 FROM "pages" p WHERE p.id = OLD.page_id AND p.current_version > OLD.number
    ) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'page_versions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
-- As before, and for one version removed with the only page version that used it (5.5), which sets
-- this for its transaction.
CREATE OR REPLACE FUNCTION "refuse_file_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (
    current_setting('scribehall.purging_file', true) = OLD.file_id::text
    OR current_setting('scribehall.removing_file_version', true) = OLD.id::text
  ) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT OLD.visible_to_readers AND NEW.visible_to_readers
    AND to_jsonb(NEW) - 'visible_to_readers' = to_jsonb(OLD) - 'visible_to_readers' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'file_versions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "refuse_removed_page_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('scribehall.purging_page', true) = OLD.page_id::text THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'removed_page_versions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "removed_page_versions_append_only_row" BEFORE UPDATE OR DELETE ON "removed_page_versions"
FOR EACH ROW EXECUTE FUNCTION "refuse_removed_page_version_change"();
--> statement-breakpoint
CREATE TRIGGER "removed_page_versions_append_only_truncate" BEFORE TRUNCATE ON "removed_page_versions"
FOR EACH STATEMENT EXECUTE FUNCTION "refuse_removed_page_version_change"();
