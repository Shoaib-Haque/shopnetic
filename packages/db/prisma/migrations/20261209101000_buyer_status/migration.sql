-- Buyer status columns and permissions (plan/43 BM1). Expand-only.

ALTER TABLE "identity"."account"
  ADD COLUMN "buyer_status" "identity"."BuyerStatus" NOT NULL DEFAULT 'active',
  ADD COLUMN "buyer_status_changed_at" TIMESTAMPTZ(6),
  ADD COLUMN "deletion_due_at" TIMESTAMPTZ(6);

CREATE INDEX "account_buyer_status_idx" ON "identity"."account" ("buyer_status");

-- buyer:read and buyer:suspend for every staff role that works with buyers (BM-D1);
-- buyer:ban and buyer:anonymize for Super Admin only.
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at") VALUES
  (gen_random_uuid(), 'buyer:read', 'See buyers and their account status', now()),
  (gen_random_uuid(), 'buyer:suspend', 'Suspend and reinstate a buyer', now()),
  (gen_random_uuid(), 'buyer:ban', 'Ban a buyer and lift a ban', now()),
  (gen_random_uuid(), 'buyer:anonymize', 'Clear a buyer''s personal data (GDPR)', now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" IN ('SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN') AND p."key" IN ('buyer:read', 'buyer:suspend')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" = 'SUPER_ADMIN' AND p."key" IN ('buyer:ban', 'buyer:anonymize')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
