-- RT0 Migration B (RT-T5): Link payment.refund to orders.return_request and store refund breakdown.
-- Expand-only; existing rows keep working with 0 defaults.

ALTER TABLE "payment"."refund"
  ADD COLUMN IF NOT EXISTS "return_id" UUID,
  ADD COLUMN IF NOT EXISTS "items_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "item_tax_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shipping_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "shipping_tax_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "pickup_fee_minor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "wallet_part_minor" BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payment_refund_return_id_fkey'
  ) THEN
    ALTER TABLE "payment"."refund"
      ADD CONSTRAINT "payment_refund_return_id_fkey"
      FOREIGN KEY ("return_id") REFERENCES "orders"."return_request"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "payment_refund_return_id_idx"
  ON "payment"."refund"("return_id");
