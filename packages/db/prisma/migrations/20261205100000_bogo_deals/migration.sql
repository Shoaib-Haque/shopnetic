-- Automatic "buy X, get Y" deals (plan/34 C4 BG1). Expand-only.
CREATE TYPE "promotion"."BogoRewardKind" AS ENUM ('free', 'percent', 'fixed');
CREATE TYPE "promotion"."BogoListRole" AS ENUM ('buy', 'get');

CREATE TABLE "promotion"."bogo_deal" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "owner_type" "promotion"."CouponOwnerType" NOT NULL,
  "seller_id" UUID NOT NULL,
  "name" VARCHAR(128) NOT NULL,
  "buy_qty" INTEGER NOT NULL,
  "get_qty" INTEGER NOT NULL,
  "reward_kind" "promotion"."BogoRewardKind" NOT NULL,
  "percent_bps" INTEGER,
  "amount_minor" BIGINT,
  "max_sets_per_order" INTEGER,
  "applies_to_sale_items" BOOLEAN NOT NULL DEFAULT false,
  "status" "promotion"."CouponStatus" NOT NULL DEFAULT 'active',
  "paused_by" VARCHAR(16),
  "budget_minor" BIGINT,
  "spent_minor" BIGINT NOT NULL DEFAULT 0,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "bogo_deal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bogo_deal_owner_type_check" CHECK ("owner_type" IN ('platform', 'seller')),
  CONSTRAINT "bogo_deal_name_check" CHECK (char_length(btrim("name")) >= 1),
  CONSTRAINT "bogo_deal_buy_qty_check" CHECK ("buy_qty" BETWEEN 1 AND 10),
  CONSTRAINT "bogo_deal_get_qty_check" CHECK ("get_qty" BETWEEN 1 AND 10),
  CONSTRAINT "bogo_deal_reward_check" CHECK (
    ("reward_kind" = 'free' AND "percent_bps" IS NULL AND "amount_minor" IS NULL) OR
    ("reward_kind" = 'percent' AND "percent_bps" BETWEEN 1 AND 10000 AND "amount_minor" IS NULL) OR
    ("reward_kind" = 'fixed' AND "amount_minor" > 0 AND "percent_bps" IS NULL)
  ),
  CONSTRAINT "bogo_deal_max_sets_check" CHECK ("max_sets_per_order" IS NULL OR "max_sets_per_order" BETWEEN 1 AND 50),
  CONSTRAINT "bogo_deal_paused_by_check" CHECK ("paused_by" IS NULL OR "paused_by" IN ('admin', 'seller')),
  CONSTRAINT "bogo_deal_budget_check" CHECK ("budget_minor" IS NULL OR "budget_minor" > 0),
  CONSTRAINT "bogo_deal_spent_check" CHECK ("spent_minor" >= 0),
  CONSTRAINT "bogo_deal_dates_check" CHECK ("ends_at" > "starts_at")
);

CREATE INDEX "bogo_deal_status_ends_at_idx" ON "promotion"."bogo_deal" ("status", "ends_at");
CREATE INDEX "bogo_deal_seller_status_idx" ON "promotion"."bogo_deal" ("seller_id", "status");

CREATE TABLE "promotion"."bogo_deal_product" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "deal_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "role" "promotion"."BogoListRole" NOT NULL,

  CONSTRAINT "bogo_deal_product_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bogo_deal_product_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "promotion"."bogo_deal"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "bogo_deal_product_deal_product_role_key" ON "promotion"."bogo_deal_product" ("deal_id", "product_id", "role");
CREATE INDEX "bogo_deal_product_product_idx" ON "promotion"."bogo_deal_product" ("product_id");

CREATE TABLE "promotion"."bogo_deal_use" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "deal_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "sets" INTEGER NOT NULL,
  "discount_minor" BIGINT NOT NULL,
  "reversed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "bogo_deal_use_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "bogo_deal_use_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "promotion"."bogo_deal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "bogo_deal_use_sets_check" CHECK ("sets" >= 1),
  CONSTRAINT "bogo_deal_use_discount_check" CHECK ("discount_minor" > 0)
);

CREATE UNIQUE INDEX "bogo_deal_use_deal_sub_order_key" ON "promotion"."bogo_deal_use" ("deal_id", "sub_order_id");
CREATE INDEX "bogo_deal_use_order_idx" ON "promotion"."bogo_deal_use" ("order_id");
CREATE INDEX "bogo_deal_use_deal_reversed_idx" ON "promotion"."bogo_deal_use" ("deal_id", "reversed_at");

-- Per-line deal saving for order pages (BG11). Informational: it is already included in
-- platform_discount_minor / seller_discount_minor, which stay the money columns (BG8).
ALTER TABLE "orders"."order_line" ADD COLUMN "deal_discount_minor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "orders"."order_line" ADD CONSTRAINT "order_line_deal_discount_check" CHECK (
  "deal_discount_minor" >= 0 AND "deal_discount_minor" <= "platform_discount_minor" + "seller_discount_minor"
);
