-- plan/47 RT3 (RT-T7 – RT-T11): the money split of a return refund, stored when the refund is
-- prepared so journals, tax reversal, credit note and reports all read the same numbers.
-- Expand-only: new nullable / defaulted columns and one new unique index.

-- Ledger parts of a return refund (0 for whole-parcel refunds).
ALTER TABLE "payment"."refund"
  ADD COLUMN IF NOT EXISTS "platform_discount_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "points_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "commission_back_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "admin_fee_minor" BIGINT NOT NULL DEFAULT 0;

-- Per returned line: what its refund took (NULL until a refund covers the line; rejected lines stay NULL).
ALTER TABLE "orders"."return_line"
  ADD COLUMN IF NOT EXISTS "refund_gross_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "refund_items_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "refund_platform_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "refund_tax_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "refund_commission_minor" BIGINT,
  ADD COLUMN IF NOT EXISTS "refund_admin_fee_minor" BIGINT;

-- Points given back / taken back per return refund (RT-T11). `sub_order_id` stays NULL on these
-- rows, so the (kind, sub_order_id) key of whole-parcel entries is not touched.
ALTER TABLE "promotion"."points_entry"
  ADD COLUMN IF NOT EXISTS "refund_id" UUID;

CREATE UNIQUE INDEX IF NOT EXISTS "points_entry_kind_refund_key"
  ON "promotion"."points_entry" ("kind", "refund_id");
