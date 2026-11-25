-- Deletion is allowed only while a file is being purged (7.6), which sets this for its transaction.
-- The only change allowed is becoming visible to readers (Phase 7, C1).
CREATE FUNCTION "refuse_file_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('scribehall.purging_file', true) = OLD.file_id::text THEN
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
CREATE TRIGGER "file_versions_append_only_row" BEFORE UPDATE OR DELETE ON "file_versions"
FOR EACH ROW EXECUTE FUNCTION "refuse_file_version_change"();
--> statement-breakpoint
CREATE TRIGGER "file_versions_append_only_truncate" BEFORE TRUNCATE ON "file_versions"
FOR EACH STATEMENT EXECUTE FUNCTION "refuse_file_version_change"();
