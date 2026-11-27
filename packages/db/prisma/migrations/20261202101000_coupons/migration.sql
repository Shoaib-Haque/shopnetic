-- Migration: 20261202101000_coupons
-- Coupon/promotion engine: C1a backend (plan/34 section 7)
--
-- 1. Insert promotion_expense platform account
-- 2. Backfill coupon:manage permission for ADMIN and SUPER_ADMIN
-- 3. Create promotion schema, enums, and coupon / coupon_claim / coupon_redemption tables
-- 4. Expand checkout_session, checkout_line, order, sub_order, order_line columns

-- ─── 1. promotion_expense platform account ──────────────────────────────────
INSERT INTO "ledger"."account" ("id", "code", "type", "owner_type", "currency", "created_at")
VALUES (
  gen_random_uuid(),
  'promotion_expense',
  'expense',
  'platform',
  'USD',
  now()
)
ON CONFLICT ("code") DO NOTHING;

-- ─── 2. Backfill coupon:manage permission ────────────────────────────────────
INSERT INTO "identity"."permission" ("id", "key", "description", "created_at")
VALUES (gen_random_uuid(), 'coupon:manage', 'Create, update, and pause platform, seller, and co-funded coupons', now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "identity"."role_permission" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "identity"."role" r, "identity"."permission" p
WHERE r."key" IN ('ADMIN', 'SUPER_ADMIN') AND p."key" = 'coupon:manage'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

-- ─── 3. promotion schema ────────────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS "promotion";

CREATE TYPE "promotion"."CouponOwnerType" AS ENUM ('platform', 'seller', 'co_funded');
CREATE TYPE "promotion"."CouponKind" AS ENUM ('percent', 'fixed');
CREATE TYPE "promotion"."CouponStatus" AS ENUM ('active', 'paused', 'ended');

-- coupon -----------------------------------------------------------------------
CREATE TABLE "promotion"."coupon" (
  "id"                    UUID                         NOT NULL DEFAULT gen_random_uuid(),
  "owner_type"            "promotion"."CouponOwnerType" NOT NULL,
  "seller_id"             UUID,
  "name"                  VARCHAR(128)                 NOT NULL,
  "kind"                  "promotion"."CouponKind"      NOT NULL,
  "code"                  VARCHAR(64)                  NOT NULL,
  "code_normalized"       VARCHAR(64)                  NOT NULL,
  "percent_bps"           INTEGER,
  "max_discount_minor"    BIGINT,
  "amount_minor"          BIGINT,
  "min_spend_minor"       BIGINT                       NOT NULL DEFAULT 0,
  "platform_share_pct"    INTEGER                      NOT NULL DEFAULT 0,
  "applies_to_sale_items" BOOLEAN                      NOT NULL DEFAULT false,
  "is_public"             BOOLEAN                      NOT NULL DEFAULT false,
  "status"                "promotion"."CouponStatus"    NOT NULL DEFAULT 'active',
  "max_redemptions"       INTEGER,
  "max_per_buyer"         INTEGER                      NOT NULL DEFAULT 1,
  "budget_minor"          BIGINT,
  "redemption_count"      INTEGER                      NOT NULL DEFAULT 0,
  "spent_minor"           BIGINT                       NOT NULL DEFAULT 0,
  "starts_at"             TIMESTAMPTZ(6)               NOT NULL,
  "ends_at"               TIMESTAMPTZ(6)               NOT NULL,
  "seller_accepted_at"    TIMESTAMPTZ(6),
  "seller_stopped_at"     TIMESTAMPTZ(6),
  "created_at"            TIMESTAMPTZ(6)               NOT NULL DEFAULT now(),
  "updated_at"            TIMESTAMPTZ(6)               NOT NULL DEFAULT now(),
  CONSTRAINT "coupon_pkey"                 PRIMARY KEY ("id"),
  CONSTRAINT "coupon_code_normalized_key"  UNIQUE ("code_normalized"),
  CONSTRAINT "coupon_dates_check"          CHECK ("ends_at" > "starts_at"),
  CONSTRAINT "coupon_percent_bps_check"    CHECK ("kind" != 'percent' OR ("percent_bps" >= 1 AND "percent_bps" <= 10000)),
  CONSTRAINT "coupon_fixed_amount_check"   CHECK ("kind" != 'fixed' OR "amount_minor" > 0),
  CONSTRAINT "coupon_platform_share_check" CHECK ("platform_share_pct" >= 0 AND "platform_share_pct" <= 100)
);

CREATE INDEX "coupon_seller_status_idx"  ON "promotion"."coupon" ("seller_id", "status");
CREATE INDEX "coupon_status_ends_at_idx" ON "promotion"."coupon" ("status", "ends_at");

-- coupon_claim (held during checkout window) ------------------------------------
CREATE TABLE "promotion"."coupon_claim" (
  "id"                  UUID           NOT NULL DEFAULT gen_random_uuid(),
  "coupon_id"           UUID           NOT NULL,
  "session_id"          UUID           NOT NULL,
  "account_id"          UUID           NOT NULL,
  "discount_minor"      BIGINT         NOT NULL,
  "platform_part_minor" BIGINT         NOT NULL DEFAULT 0,
  "seller_part_minor"   BIGINT         NOT NULL DEFAULT 0,
  "expires_at"          TIMESTAMPTZ(6) NOT NULL,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "coupon_claim_pkey"        PRIMARY KEY ("id"),
  CONSTRAINT "coupon_claim_coupon_fkey" FOREIGN KEY ("coupon_id")
    REFERENCES "promotion"."coupon" ("id") ON DELETE RESTRICT
);

CREATE UNIQUE INDEX "coupon_claim_coupon_session_key" ON "promotion"."coupon_claim" ("coupon_id", "session_id");
CREATE INDEX "coupon_claim_coupon_expires_idx" ON "promotion"."coupon_claim" ("coupon_id", "expires_at");
CREATE INDEX "coupon_claim_session_idx"        ON "promotion"."coupon_claim" ("session_id");
CREATE INDEX "coupon_claim_account_coupon_idx" ON "promotion"."coupon_claim" ("account_id", "coupon_id");

-- coupon_redemption (committed at order placement) ------------------------------
CREATE TABLE "promotion"."coupon_redemption" (
  "id"                  UUID           NOT NULL DEFAULT gen_random_uuid(),
  "coupon_id"           UUID           NOT NULL,
  "order_id"            UUID           NOT NULL,
  "account_id"          UUID           NOT NULL,
  "discount_minor"      BIGINT         NOT NULL,
  "platform_part_minor" BIGINT         NOT NULL DEFAULT 0,
  "seller_part_minor"   BIGINT         NOT NULL DEFAULT 0,
  "reversed_at"         TIMESTAMPTZ(6),
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "coupon_redemption_pkey"             PRIMARY KEY ("id"),
  CONSTRAINT "coupon_redemption_coupon_order_key" UNIQUE ("coupon_id", "order_id"),
  CONSTRAINT "coupon_redemption_coupon_fkey"      FOREIGN KEY ("coupon_id")
    REFERENCES "promotion"."coupon" ("id") ON DELETE RESTRICT
);

CREATE INDEX "coupon_redemption_coupon_account_active_idx"
  ON "promotion"."coupon_redemption" ("coupon_id", "account_id")
  WHERE "reversed_at" IS NULL;
CREATE INDEX "coupon_redemption_order_idx" ON "promotion"."coupon_redemption" ("order_id");

-- ─── 4. Expand existing tables (expand-only) ────────────────────────────────

-- checkout_session
ALTER TABLE "orders"."checkout_session"
  ADD COLUMN IF NOT EXISTS "discount_total_minor" BIGINT NOT NULL DEFAULT 0;

-- checkout_line
ALTER TABLE "orders"."checkout_line"
  ADD COLUMN IF NOT EXISTS "list_unit_price_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "on_sale"               BOOLEAN NOT NULL DEFAULT false;

-- order
ALTER TABLE "orders"."order"
  ADD COLUMN IF NOT EXISTS "discount_total_minor" BIGINT NOT NULL DEFAULT 0;

-- sub_order
ALTER TABLE "orders"."sub_order"
  ADD COLUMN IF NOT EXISTS "platform_discount_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "seller_discount_minor"   BIGINT NOT NULL DEFAULT 0;

-- order_line
ALTER TABLE "orders"."order_line"
  ADD COLUMN IF NOT EXISTS "list_unit_price_minor"    BIGINT,
  ADD COLUMN IF NOT EXISTS "on_sale"                  BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "platform_discount_minor"  BIGINT  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "seller_discount_minor"    BIGINT  NOT NULL DEFAULT 0;
