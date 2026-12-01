-- Seller volume prices (plan/34 C5 VP1). Expand-only.
CREATE TABLE "promotion"."volume_price" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "seller_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "status" "promotion"."CouponStatus" NOT NULL DEFAULT 'active',
  "paused_by" VARCHAR(16),
  "starts_at" TIMESTAMPTZ(6),
  "ends_at" TIMESTAMPTZ(6),
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "volume_price_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "volume_price_status_check" CHECK ("status" IN ('active', 'paused')),
  CONSTRAINT "volume_price_paused_by_check" CHECK ("paused_by" IS NULL OR "paused_by" IN ('admin', 'seller')),
  CONSTRAINT "volume_price_dates_check" CHECK ("starts_at" IS NULL OR "ends_at" IS NULL OR "ends_at" > "starts_at")
);

-- One live rule per seller and product (CP-D35); deleted rows keep their history.
CREATE UNIQUE INDEX "volume_price_seller_product_live_key" ON "promotion"."volume_price" ("seller_id", "product_id") WHERE "deleted_at" IS NULL;
CREATE INDEX "volume_price_seller_status_idx" ON "promotion"."volume_price" ("seller_id", "status");
CREATE INDEX "volume_price_product_idx" ON "promotion"."volume_price" ("product_id");

CREATE TABLE "promotion"."volume_price_step" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "volume_price_id" UUID NOT NULL,
  "min_qty" INTEGER NOT NULL,
  "percent_bps" INTEGER NOT NULL,

  CONSTRAINT "volume_price_step_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "volume_price_step_volume_price_id_fkey" FOREIGN KEY ("volume_price_id") REFERENCES "promotion"."volume_price"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "volume_price_step_min_qty_check" CHECK ("min_qty" BETWEEN 2 AND 999),
  CONSTRAINT "volume_price_step_percent_check" CHECK ("percent_bps" BETWEEN 1 AND 5000)
);

CREATE UNIQUE INDEX "volume_price_step_rule_qty_key" ON "promotion"."volume_price_step" ("volume_price_id", "min_qty");

-- Volume % that set the line's unit price (VP1, VP6). Informational; 0 when no break applied.
ALTER TABLE "orders"."checkout_line" ADD COLUMN "volume_bps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "orders"."checkout_line" ADD CONSTRAINT "checkout_line_volume_bps_check" CHECK ("volume_bps" BETWEEN 0 AND 5000) NOT VALID;
ALTER TABLE "orders"."order_line" ADD COLUMN "volume_bps" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "orders"."order_line" ADD CONSTRAINT "order_line_volume_bps_check" CHECK ("volume_bps" BETWEEN 0 AND 5000) NOT VALID;
