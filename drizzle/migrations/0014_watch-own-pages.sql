-- Automatic watching (9.2), for pages that exist already: their owners and the contributors of their
-- versions, if still active.
INSERT INTO "watches" ("organization_id", "user_id", "page_id", "state")
SELECT p."organization_id", u."id", p."id", 'watching'
FROM "pages" p
JOIN "users" u ON u."status" = 'active' AND (
  u."id" = p."owner_user_id"
  OR EXISTS (
    SELECT 1 FROM "page_versions" v WHERE v."page_id" = p."id" AND u."id" = ANY (v."contributor_user_ids")
  )
)
ON CONFLICT DO NOTHING;
