-- The product is now Auralith Knowledge Hub. The transaction settings and the notify channel lose
-- the old name; each function keeps its behavior from 0007 and 0012.
CREATE OR REPLACE FUNCTION "refuse_page_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('auralith.purging_page', true) = OLD.page_id::text THEN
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
CREATE OR REPLACE FUNCTION "refuse_file_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (
    current_setting('auralith.purging_file', true) = OLD.file_id::text
    OR current_setting('auralith.removing_file_version', true) = OLD.id::text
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
CREATE OR REPLACE FUNCTION "refuse_removed_page_version_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('auralith.purging_page', true) = OLD.page_id::text THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'removed_page_versions is append-only' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "notify_live_access"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('auralith_access', '');
  RETURN NULL;
END;
$$;
