-- Add paused_by to promotion.coupon so admin pauses cannot be resumed by sellers (N2, CP-D5)
ALTER TABLE "promotion"."coupon"
  ADD COLUMN IF NOT EXISTS "paused_by" VARCHAR(16);

ALTER TABLE "promotion"."coupon"
  ADD CONSTRAINT "coupon_paused_by_check" CHECK (
    "paused_by" IS NULL OR "paused_by" IN ('admin', 'seller')
  );
