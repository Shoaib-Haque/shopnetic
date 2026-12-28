-- plan/55 FR1: an order that waits for the payment check (FR-T1). New nullable columns only: held =
-- "held_at" set and "hold_released_at" empty. Orders from before this stay as they are.
ALTER TABLE "orders"."order"
  ADD COLUMN "held_at" TIMESTAMPTZ(6),
  ADD COLUMN "hold_released_at" TIMESTAMPTZ(6);

ALTER TABLE "orders"."order"
  ADD CONSTRAINT "order_hold_chk" CHECK ("hold_released_at" IS NULL OR "held_at" IS NOT NULL);

-- FR-T10: could not be confirmed.
ALTER TYPE "orders"."CancelReason" ADD VALUE IF NOT EXISTS 'fraud_check' BEFORE 'other';
