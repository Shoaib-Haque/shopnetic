-- plan/51 DG4 (DG-T46): a refunded unit whose key was never shown gives the key back to stock,
-- so its access row keeps no key. Only loosens the check: every row valid before stays valid.
ALTER TABLE "digital"."access" DROP CONSTRAINT "access_kind_check";
ALTER TABLE "digital"."access" ADD CONSTRAINT "access_kind_check" CHECK (
  ("kind" = 'key' AND "ends_at" IS NULL AND ("license_key_id" IS NOT NULL OR "status" = 'refunded')) OR
  ("kind" = 'file' AND "license_key_id" IS NULL AND "ends_at" IS NOT NULL)
);
