-- Add free_shipping coupon constraints and shipping discount columns on checkout/order tables (plan/34 C2)
ALTER TABLE "promotion"."coupon"
  ADD CONSTRAINT "coupon_free_shipping_values_check" CHECK (
    "kind" <> 'free_shipping' OR ("percent_bps" IS NULL AND "amount_minor" IS NULL)
  ),
  ADD CONSTRAINT "coupon_free_shipping_owner_check" CHECK (
    "kind" <> 'free_shipping' OR "owner_type" <> 'co_funded'
  );

ALTER TABLE "orders"."checkout_session"
  ADD COLUMN IF NOT EXISTS "shipping_discount_total_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "orders"."order"
  ADD COLUMN IF NOT EXISTS "shipping_discount_total_minor" BIGINT NOT NULL DEFAULT 0;

ALTER TABLE "orders"."sub_order"
  ADD COLUMN IF NOT EXISTS "platform_shipping_discount_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "seller_shipping_discount_minor" BIGINT NOT NULL DEFAULT 0,
  ADD CONSTRAINT "sub_order_shipping_discounts_check" CHECK (
    "platform_shipping_discount_minor" >= 0 AND
    "seller_shipping_discount_minor" >= 0 AND
    ("platform_shipping_discount_minor" + "seller_shipping_discount_minor") <= "shipping_minor"
  );
