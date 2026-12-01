-- Loyalty points (plan/34 C6a LP1–LP8). Expand-only.
--
-- 1. points_liability platform ledger account (LP6)
-- 2. points:adjust permission for ADMIN and SUPER_ADMIN (CP-D50)
-- 3. promotion.points_account, points_entry, points_allocation
-- 4. points columns on checkout_session, order, sub_order

-- ─── 1. points_liability ────────────────────────────────────────────────────
INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type", "currency", "created_at")
VALUES (gen_random_uuid(), 'points_liability', 'liability', 'platform', 'USD', now())
ON CONFLICT ("code") DO NOTHING;

-- ─── 2. points:adjust ───────────────────────────────────────────────────────
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at")
VALUES (gen_random_uuid(), 'points:adjust', 'Add or remove a buyer''s loyalty points by hand', now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" IN ('ADMIN', 'SUPER_ADMIN') AND p."key" = 'points:adjust'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- ─── 3. points tables ───────────────────────────────────────────────────────
CREATE TYPE "promotion"."PointsEntryKind" AS ENUM (
  'earn', 'earn_reversed', 'spend', 'spend_reversed', 'adjust', 'checkin', 'expire'
);

-- One per buyer. `balance` is a cache of the sum of the buyer's entries (LP1).
CREATE TABLE "promotion"."points_account" (
  "account_id" UUID NOT NULL,
  "balance" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "points_account_pkey" PRIMARY KEY ("account_id"),
  CONSTRAINT "points_account_balance_check" CHECK ("balance" >= 0)
);

-- Signed points. An entry that adds new points (earn, adjust +, check-in) is a batch with
-- `expires_at` and `remaining`: its points not yet spent, reversed or expired (CP-D45).
CREATE TABLE "promotion"."points_entry" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "account_id" UUID NOT NULL,
  "kind" "promotion"."PointsEntryKind" NOT NULL,
  "points" INTEGER NOT NULL,
  "order_id" UUID,
  "sub_order_id" UUID,
  "staff_account_id" UUID,
  "reason" VARCHAR(500),
  "expires_at" TIMESTAMPTZ(6),
  "remaining" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "points_entry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "points_entry_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "promotion"."points_account"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "points_entry_points_check" CHECK ("points" <> 0),
  CONSTRAINT "points_entry_batch_check" CHECK (
    ("remaining" IS NULL AND "expires_at" IS NULL)
    OR ("remaining" BETWEEN 0 AND "points" AND "expires_at" IS NOT NULL)
  )
);

-- Earn, earn reversed, spend and spend reversed happen at most once per parcel (LP2, LP3, LP5).
CREATE UNIQUE INDEX "points_entry_kind_sub_order_key" ON "promotion"."points_entry" ("kind", "sub_order_id");
CREATE INDEX "points_entry_account_created_idx" ON "promotion"."points_entry" ("account_id", "created_at" DESC);
CREATE INDEX "points_entry_open_batch_idx" ON "promotion"."points_entry" ("account_id", "expires_at") WHERE "remaining" > 0;
CREATE INDEX "points_entry_order_idx" ON "promotion"."points_entry" ("order_id");

-- Which batches a negative entry took its points from, so a reversal puts them back (LP5).
CREATE TABLE "promotion"."points_allocation" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "entry_id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "points" INTEGER NOT NULL,

  CONSTRAINT "points_allocation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "points_allocation_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "promotion"."points_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "points_allocation_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "promotion"."points_entry"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "points_allocation_points_check" CHECK ("points" > 0)
);

CREATE UNIQUE INDEX "points_allocation_entry_batch_key" ON "promotion"."points_allocation" ("entry_id", "batch_id");
CREATE INDEX "points_allocation_batch_idx" ON "promotion"."points_allocation" ("batch_id");

-- ─── 4. checkout and order columns ──────────────────────────────────────────
-- The points the buyer chose (steps of 100) and the points discount now applied (1 point = 1 cent).
ALTER TABLE "orders"."checkout_session" ADD COLUMN "points_requested" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "orders"."checkout_session" ADD COLUMN "points_discount_minor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "orders"."checkout_session" ADD CONSTRAINT "checkout_session_points_check" CHECK ("points_requested" >= 0 AND "points_discount_minor" >= 0) NOT VALID;
-- Part of discount_total_minor / platform_discount_minor that was paid with points (LP4, LP6).
ALTER TABLE "orders"."order" ADD COLUMN "points_discount_minor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "orders"."sub_order" ADD COLUMN "points_discount_minor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "orders"."sub_order" ADD CONSTRAINT "sub_order_points_discount_check" CHECK ("points_discount_minor" >= 0 AND "points_discount_minor" <= "platform_discount_minor") NOT VALID;
