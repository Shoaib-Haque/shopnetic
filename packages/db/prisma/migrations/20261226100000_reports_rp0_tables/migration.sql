-- RP-T2: Reporting daily rollup tables and source indexes (plan/30 section 3.1).
-- Expand-only; no existing data modified.

CREATE SCHEMA IF NOT EXISTS "report";

CREATE TABLE IF NOT EXISTS "report"."daily_seller" (
  "day" DATE NOT NULL,
  "seller_id" UUID NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "paid_parcels" INTEGER NOT NULL DEFAULT 0,
  "units" INTEGER NOT NULL DEFAULT 0,
  "placed_parcels" INTEGER NOT NULL DEFAULT 0,
  "item_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "shipping_charged_minor" BIGINT NOT NULL DEFAULT 0,
  "gross_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "seller_discount_minor" BIGINT NOT NULL DEFAULT 0,
  "platform_discount_minor" BIGINT NOT NULL DEFAULT 0,
  "tax_collected_minor" BIGINT NOT NULL DEFAULT 0,
  "buyer_paid_minor" BIGINT NOT NULL DEFAULT 0,
  "commission_minor" BIGINT NOT NULL DEFAULT 0,
  "refunds_count" INTEGER NOT NULL DEFAULT 0,
  "refunds_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_without_tax_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_tax_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_units" INTEGER NOT NULL DEFAULT 0,
  "net_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "cancelled_buyer" INTEGER NOT NULL DEFAULT 0,
  "cancelled_seller" INTEGER NOT NULL DEFAULT 0,
  "cancelled_admin" INTEGER NOT NULL DEFAULT 0,
  "cancelled_system" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "daily_seller_pkey" PRIMARY KEY ("day", "seller_id", "currency")
);
CREATE INDEX IF NOT EXISTS "daily_seller_seller_day_idx"
  ON "report"."daily_seller"("seller_id", "day");

CREATE TABLE IF NOT EXISTS "report"."daily_product" (
  "day" DATE NOT NULL,
  "seller_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "variant_id" UUID NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "category_id" UUID,
  "units" INTEGER NOT NULL DEFAULT 0,
  "item_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_units" INTEGER NOT NULL DEFAULT 0,
  "refunded_item_minor" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "daily_product_pkey" PRIMARY KEY ("day", "seller_id", "product_id", "variant_id", "currency")
);
CREATE INDEX IF NOT EXISTS "daily_product_seller_day_idx"
  ON "report"."daily_product"("seller_id", "day");
CREATE INDEX IF NOT EXISTS "daily_product_product_day_idx"
  ON "report"."daily_product"("product_id", "day");

CREATE TABLE IF NOT EXISTS "report"."daily_platform" (
  "day" DATE NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "orders" INTEGER NOT NULL DEFAULT 0,
  "paid_parcels" INTEGER NOT NULL DEFAULT 0,
  "units" INTEGER NOT NULL DEFAULT 0,
  "placed_orders" INTEGER NOT NULL DEFAULT 0,
  "placed_parcels" INTEGER NOT NULL DEFAULT 0,
  "item_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "shipping_charged_minor" BIGINT NOT NULL DEFAULT 0,
  "gross_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "seller_discount_minor" BIGINT NOT NULL DEFAULT 0,
  "platform_discount_minor" BIGINT NOT NULL DEFAULT 0,
  "tax_collected_minor" BIGINT NOT NULL DEFAULT 0,
  "buyer_paid_minor" BIGINT NOT NULL DEFAULT 0,
  "commission_minor" BIGINT NOT NULL DEFAULT 0,
  "commission_reversal_minor" BIGINT NOT NULL DEFAULT 0,
  "refunds_count" INTEGER NOT NULL DEFAULT 0,
  "refunds_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_without_tax_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_tax_minor" BIGINT NOT NULL DEFAULT 0,
  "refunded_units" INTEGER NOT NULL DEFAULT 0,
  "net_sales_minor" BIGINT NOT NULL DEFAULT 0,
  "card_fees_minor" BIGINT NOT NULL DEFAULT 0,
  "chargeback_opened_count" INTEGER NOT NULL DEFAULT 0,
  "chargeback_opened_minor" BIGINT NOT NULL DEFAULT 0,
  "chargeback_fee_minor" BIGINT NOT NULL DEFAULT 0,
  "chargeback_lost_count" INTEGER NOT NULL DEFAULT 0,
  "chargeback_lost_minor" BIGINT NOT NULL DEFAULT 0,
  "payouts_sent_minor" BIGINT NOT NULL DEFAULT 0,
  "platform_net_minor" BIGINT NOT NULL DEFAULT 0,
  "cancelled_buyer" INTEGER NOT NULL DEFAULT 0,
  "cancelled_seller" INTEGER NOT NULL DEFAULT 0,
  "cancelled_admin" INTEGER NOT NULL DEFAULT 0,
  "cancelled_system" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "daily_platform_pkey" PRIMARY KEY ("day", "currency")
);

CREATE TABLE IF NOT EXISTS "report"."daily_seller_money" (
  "day" DATE NOT NULL,
  "seller_id" UUID NOT NULL,
  "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  "commission_minor" BIGINT NOT NULL DEFAULT 0,
  "refund_minor" BIGINT NOT NULL DEFAULT 0,
  "reserve_hold_minor" BIGINT NOT NULL DEFAULT 0,
  "reserve_release_minor" BIGINT NOT NULL DEFAULT 0,
  "owed_offset_minor" BIGINT NOT NULL DEFAULT 0,
  "payout_transfer_minor" BIGINT NOT NULL DEFAULT 0,
  "payout_transfer_reversal_minor" BIGINT NOT NULL DEFAULT 0,
  "payout_outside_minor" BIGINT NOT NULL DEFAULT 0,
  "release_minor" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "daily_seller_money_pkey" PRIMARY KEY ("day", "seller_id", "currency")
);
CREATE INDEX IF NOT EXISTS "daily_seller_money_seller_day_idx"
  ON "report"."daily_seller_money"("seller_id", "day");

CREATE TABLE IF NOT EXISTS "report"."daily_ops" (
  "day" DATE NOT NULL,
  "sellers_applied" INTEGER NOT NULL DEFAULT 0,
  "sellers_approved" INTEGER NOT NULL DEFAULT 0,
  "seller_approval_hours" BIGINT NOT NULL DEFAULT 0,
  "kyc_reviewed" INTEGER NOT NULL DEFAULT 0,
  "kyc_review_hours" BIGINT NOT NULL DEFAULT 0,
  "disputes_opened" INTEGER NOT NULL DEFAULT 0,
  "disputes_resolved" INTEGER NOT NULL DEFAULT 0,
  "dispute_resolve_hours" BIGINT NOT NULL DEFAULT 0,
  "fraud_reports_opened" INTEGER NOT NULL DEFAULT 0,
  "fraud_reports_resolved" INTEGER NOT NULL DEFAULT 0,
  "reviews_hidden" INTEGER NOT NULL DEFAULT 0,
  "parcels_flagged_late" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "daily_ops_pkey" PRIMARY KEY ("day")
);

CREATE TABLE IF NOT EXISTS "report"."rollup_day" (
  "day" DATE NOT NULL,
  "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "final" BOOLEAN NOT NULL DEFAULT false,
  "final_at" TIMESTAMPTZ(6),
  "ledger_ok" BOOLEAN,
  CONSTRAINT "rollup_day_pkey" PRIMARY KEY ("day")
);

-- Source table indexes for daily rollup queries (none of these 5 existed yet)
CREATE INDEX IF NOT EXISTS "payment_capture_succeeded_at_idx" ON "payment"."capture"("succeeded_at");
CREATE INDEX IF NOT EXISTS "payment_refund_succeeded_at_idx" ON "payment"."refund"("succeeded_at");
CREATE INDEX IF NOT EXISTS "cash_collection_created_at_idx" ON "payment"."cash_collection"("created_at");
CREATE INDEX IF NOT EXISTS "sub_order_cancelled_at_idx" ON "orders"."sub_order"("cancelled_at");
CREATE INDEX IF NOT EXISTS "order_placed_at_idx" ON "orders"."order"("placed_at");
