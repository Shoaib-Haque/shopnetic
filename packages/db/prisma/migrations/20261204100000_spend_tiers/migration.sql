-- Automatic spend tiers (plan/34 C3 ST1)
CREATE TABLE "promotion"."spend_tier" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "owner_type" "promotion"."CouponOwnerType" NOT NULL,
  "seller_id" UUID,
  "name" VARCHAR(128) NOT NULL,
  "applies_to_sale_items" BOOLEAN NOT NULL DEFAULT false,
  "status" "promotion"."CouponStatus" NOT NULL DEFAULT 'active',
  "paused_by" VARCHAR(16),
  "budget_minor" BIGINT,
  "spent_minor" BIGINT NOT NULL DEFAULT 0,
  "starts_at" TIMESTAMPTZ(6) NOT NULL,
  "ends_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "spend_tier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "spend_tier_owner_type_check" CHECK ("owner_type" IN ('platform', 'seller')),
  CONSTRAINT "spend_tier_seller_id_check" CHECK (
    ("owner_type" = 'platform' AND "seller_id" IS NULL) OR
    ("owner_type" = 'seller' AND "seller_id" IS NOT NULL)
  ),
  CONSTRAINT "spend_tier_budget_check" CHECK ("budget_minor" IS NULL OR "budget_minor" > 0),
  CONSTRAINT "spend_tier_spent_check" CHECK ("spent_minor" >= 0),
  CONSTRAINT "spend_tier_dates_check" CHECK ("ends_at" > "starts_at")
);

CREATE INDEX "spend_tier_status_ends_at_idx" ON "promotion"."spend_tier" ("status", "ends_at");
CREATE INDEX "spend_tier_seller_status_idx" ON "promotion"."spend_tier" ("seller_id", "status");

CREATE TABLE "promotion"."spend_tier_step" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tier_id" UUID NOT NULL,
  "threshold_minor" BIGINT NOT NULL,
  "save_minor" BIGINT NOT NULL,

  CONSTRAINT "spend_tier_step_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "spend_tier_step_tier_id_fkey" FOREIGN KEY ("tier_id") REFERENCES "promotion"."spend_tier"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "spend_tier_step_threshold_check" CHECK ("threshold_minor" > 0),
  CONSTRAINT "spend_tier_step_save_check" CHECK ("save_minor" > 0 AND "save_minor" < "threshold_minor")
);

CREATE UNIQUE INDEX "spend_tier_step_tier_threshold_key" ON "promotion"."spend_tier_step" ("tier_id", "threshold_minor");

CREATE TABLE "promotion"."spend_tier_use" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tier_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "sub_order_id" UUID NOT NULL,
  "account_id" UUID NOT NULL,
  "discount_minor" BIGINT NOT NULL,
  "reversed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "spend_tier_use_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "spend_tier_use_tier_id_fkey" FOREIGN KEY ("tier_id") REFERENCES "promotion"."spend_tier"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "spend_tier_use_tier_sub_order_key" ON "promotion"."spend_tier_use" ("tier_id", "sub_order_id");
CREATE INDEX "spend_tier_use_order_idx" ON "promotion"."spend_tier_use" ("order_id");
CREATE INDEX "spend_tier_use_tier_reversed_idx" ON "promotion"."spend_tier_use" ("tier_id", "reversed_at");
