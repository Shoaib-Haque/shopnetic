-- Backfill product:propose permission and grant to SELLER, ADMIN, SUPER_ADMIN roles

-- 1. Insert product:propose permission if it does not already exist
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at")
VALUES (gen_random_uuid(), 'product:propose', 'Propose new products for catalog review', NOW())
ON CONFLICT ("key") DO NOTHING;

-- 2. Grant product:propose to SELLER role
INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" = 'SELLER' AND p."key" = 'product:propose'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- 3. Grant product:propose to ADMIN role
INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" = 'ADMIN' AND p."key" = 'product:propose'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- 4. Grant product:propose to SUPER_ADMIN role
INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" = 'SUPER_ADMIN' AND p."key" = 'product:propose'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
