-- plan/55 FR2 (FR-T14): permissions for databases that are not seeded again. Additive only.
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at")
VALUES
  (gen_random_uuid(), 'fraud:review', 'See order checks, approve or cancel a waiting order', now()),
  (gen_random_uuid(), 'fraud:manage', 'Change fraud limits and switch order holds on or off', now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE (p."key" = 'fraud:review' AND r."key" IN ('SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'))
   OR (p."key" = 'fraud:manage' AND r."key" IN ('ADMIN', 'SUPER_ADMIN'))
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
