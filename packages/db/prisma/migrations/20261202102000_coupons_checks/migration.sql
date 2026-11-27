-- Add coupon and sub_order discount integrity CHECK constraints (L4)
ALTER TABLE "promotion"."coupon"
  ADD CONSTRAINT "coupon_seller_id_check" CHECK (
    ("owner_type" = 'platform' AND "seller_id" IS NULL) OR
    ("owner_type" <> 'platform' AND "seller_id" IS NOT NULL)
  ),
  ADD CONSTRAINT "coupon_co_funded_share_check" CHECK (
    "owner_type" <> 'co_funded' OR ("platform_share_pct" >= 1 AND "platform_share_pct" <= 99)
  );

ALTER TABLE "orders"."sub_order"
  ADD CONSTRAINT "sub_order_discounts_check" CHECK (
    "platform_discount_minor" >= 0 AND
    "seller_discount_minor" >= 0 AND
    ("platform_discount_minor" + "seller_discount_minor") <= "items_subtotal_minor"
  );
